// SPDX-License-Identifier: GPL-2.0-only
/*
 * zte-npu-stat: Zero-fork native C11 telemetry collector for ZTE ZX279133/ZX279132
 * NPU hardware acceleration, Smart SQM v5 / PLCR-4K QoS, BTTL SEC crypto, PVT sensor,
 * CPUFreq, and dual-slot boot status.
 *
 * Usage:
 *   zte-npu-stat --json      Emit compact JSON snapshot for LuCI / Vantage rpcd (<2 ms)
 *   zte-npu-stat --cpuusage  Emit concise single-line summary for /sbin/cpuusage
 */
#define _DEFAULT_SOURCE
#define _POSIX_C_SOURCE 200809L

#include "zte_core.h"

#include <ctype.h>
#include <errno.h>
#include <fcntl.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <time.h>
#include <unistd.h>

/* Self-contained BTTL SEC UAPI subset (/dev/zx279133-sec) */
#define ZX_SEC_IOC_MAGIC	'Z'
struct zx_sec_info_uapi {
	__u32 abi_version;
	__u32 queue_id;
	__u32 queue_depth;
	__u32 max_batch;
	__u32 arena_size;
	__u32 slot_size;
	__u32 max_op_len;
	__u32 max_sessions;
	__u64 alg_mask;
};
#define ZX_SEC_IOC_GET_INFO	_IOR(ZX_SEC_IOC_MAGIC, 0x01, struct zx_sec_info_uapi)

static bool path_exists(const char *abs_path)
{
	char rel[320];

	return access(zc_rel_path(abs_path, rel, sizeof(rel)), F_OK) == 0;
}

static bool read_line_trimmed(const char *abs_path, char *out, size_t out_sz)
{
	char rel[320];
	FILE *fp;
	size_t n;

	if (!out || out_sz == 0)
		return false;
	out[0] = '\0';
	fp = fopen(zc_rel_path(abs_path, rel, sizeof(rel)), "r");
	if (!fp)
		return false;
	if (!fgets(out, (int)out_sz, fp)) {
		fclose(fp);
		out[0] = '\0';
		return false;
	}
	fclose(fp);
	n = strlen(out);
	while (n > 0 && (out[n - 1] == '\n' || out[n - 1] == '\r' ||
			 out[n - 1] == ' ' || out[n - 1] == '\t'))
		out[--n] = '\0';
	return true;
}

static bool read_long_file(const char *abs_path, long *val_out)
{
	char buf[64];
	char *end = NULL;
	long v;

	if (!read_line_trimmed(abs_path, buf, sizeof(buf)) || !buf[0])
		return false;
	errno = 0;
	v = strtol(buf, &end, 0);
	if (errno != 0 || !end || end == buf)
		return false;
	*val_out = v;
	return true;
}

static unsigned int popcount64(uint64_t x)
{
	unsigned int c = 0;

	while (x) {
		x &= (x - 1ULL);
		c++;
	}
	return c;
}

static void read_pvt_sensor(long *temp_mc_out, bool *has_temp_out,
			    long *vdd_mv_out, bool *has_vdd_out)
{
	char name_path[96];
	char val_path[96];
	char name[64];

	*temp_mc_out = 0;
	*has_temp_out = false;
	*vdd_mv_out = 0;
	*has_vdd_out = false;

	for (int i = 0; i < 16; i++) {
		snprintf(name_path, sizeof(name_path), "/sys/class/hwmon/hwmon%d/name", i);
		if (!read_line_trimmed(name_path, name, sizeof(name)))
			continue;
		if (strcmp(name, "zx279133_pvt") != 0 && strcmp(name, "zx279132_pvt") != 0)
			continue;
		snprintf(val_path, sizeof(val_path), "/sys/class/hwmon/hwmon%d/temp1_input", i);
		if (read_long_file(val_path, temp_mc_out))
			*has_temp_out = true;
		snprintf(val_path, sizeof(val_path), "/sys/class/hwmon/hwmon%d/in0_input", i);
		if (read_long_file(val_path, vdd_mv_out))
			*has_vdd_out = true;
		return;
	}

	if (read_long_file("/sys/class/thermal/thermal_zone0/temp", temp_mc_out))
		*has_temp_out = true;
}

static int read_running_slot(void)
{
	long ofs = -1;

	if (!read_long_file("/sys/firmware/zx279133/slot_offset", &ofs))
		return -1;
	if (ofs == 0x600000L)
		return 0;
	if (ofs == 0x2f00000L)
		return 1;
	return -1;
}

static bool read_cpu_ticks(uint64_t *total_out, uint64_t *idle_out)
{
	char buf[256];
	unsigned long long user = 0, nice = 0, sys = 0, idle = 0;
	unsigned long long iowait = 0, irq = 0, softirq = 0, steal = 0;

	if (!read_line_trimmed("/proc/stat", buf, sizeof(buf)))
		return false;
	if (sscanf(buf, "cpu %llu %llu %llu %llu %llu %llu %llu %llu",
		   &user, &nice, &sys, &idle, &iowait, &irq, &softirq, &steal) < 4)
		return false;
	*idle_out = (uint64_t)(idle + iowait);
	*total_out = (uint64_t)(user + nice + sys + idle + iowait + irq + softirq + steal);
	return true;
}

static int sample_cpu_percent(void)
{
	uint64_t t1 = 0, i1 = 0, t2 = 0, i2 = 0;
	struct timespec ts = { .tv_sec = 0, .tv_nsec = 150000000L };

	if (!read_cpu_ticks(&t1, &i1))
		return -1;
	nanosleep(&ts, NULL);
	if (!read_cpu_ticks(&t2, &i2) || t2 <= t1)
		return 0;
	uint64_t dt = t2 - t1;
	uint64_t di = (i2 >= i1) ? (i2 - i1) : 0;
	if (di >= dt)
		return 0;
	return (int)(((dt - di) * 100ULL + (dt / 2ULL)) / dt);
}

struct npu_snapshot {
	bool ctl_ok;
	bool npu_drv;
	bool fnoffload_drv;
	bool tun_xdp_drv;
	bool dsa_switch;
	bool flowtable_hw_proc;
	char flowtable_status[24];

	bool flows_ok;
	uint32_t total_zcam;
	uint32_t total_ddr;
	uint32_t dumped_flows;
	uint32_t upstream_flows;
	uint32_t downstream_flows;
	uint32_t policed_flows;
	uint64_t active_packets;
	uint64_t active_bytes;

	bool qos_ok;
	uint32_t qos_flags;
	uint32_t seddr_mb;
	uint32_t plcr_buckets;
	uint32_t shaper_count;
	uint32_t sched_count;
	struct zte_npu_qos_shaper_entry shapers[ZTE_NPU_QOS_MAX_SHAPERS];

	bool telem_ok;
	uint32_t telem_flags;
	uint64_t ul_tx_bytes;
	uint64_t dl_tx_bytes;
	uint32_t usch_red_qlen_max;
	uint32_t ssch_red_qlen_max;
	uint32_t plcr_active_buckets;
	uint32_t plcr_max_buckets;
	uint64_t rx_sqm_port_hints;

	bool sqm_ok;
	uint8_t sqm_policy_enabled;
	uint8_t sqm_sensitivity;
	int32_t sqm_active_probes;
	uint32_t sqm_probes_max;
	uint32_t sqm_learned_ports;
	uint32_t sqm_active_p2p_clients;
	uint32_t sqm_flow_caps;
	uint32_t sqm_cap_buckets;
	uint32_t sqm_cap_buckets_max;
	uint64_t sqm_port_hw_hits;
	char sqm_wan_dev[16];
	struct zte_npu_sqm_qstat sqm_queues[8];

	bool clients_ok;
	uint32_t client_limits_count;
	uint32_t client_limits_cap;

	bool sec_ok;
	bool devcrypto_ready;
	bool ktls_ready;
	bool sec_kat_passed;
	uint32_t sec_queue_id;
	uint32_t sec_queue_depth;
	uint32_t sec_max_sessions;
	unsigned int sec_alg_count;

	bool has_temp;
	long temp_mc;
	bool has_vdd;
	long vdd_mv;
	bool has_cpufreq;
	long cpu_khz;
	char cpu_gov[32];
	int running_slot;
};

static void read_flowtable_summary(struct npu_snapshot *s)
{
	char line[256];
	const char *p;

	s->flowtable_hw_proc = path_exists("/proc/net/nf_flowtable_hw");
	s->flowtable_status[0] = '\0';
	if (!read_line_trimmed("/proc/net/nf_flowtable_summary", line, sizeof(line)))
		return;
	p = strstr(line, "status=");
	if (!p)
		return;
	p += 7;
	size_t i = 0;
	while (p[i] && !isspace((unsigned char)p[i]) && i + 1 < sizeof(s->flowtable_status)) {
		s->flowtable_status[i] = p[i];
		i++;
	}
	s->flowtable_status[i] = '\0';
}

static void read_sec_state(struct npu_snapshot *s)
{
	char rel[320];
	int fd;

	s->devcrypto_ready = path_exists("/dev/crypto");
	s->ktls_ready = path_exists("/sys/module/tls") || path_exists("/proc/net/tls_stat");

	fd = open(zc_rel_path("/dev/zx279133-sec", rel, sizeof(rel)), O_RDONLY | O_CLOEXEC);
	if (fd >= 0) {
		struct zx_sec_info_uapi info;
		memset(&info, 0, sizeof(info));
		if (ioctl(fd, ZX_SEC_IOC_GET_INFO, &info) == 0) {
			s->sec_ok = true;
			s->sec_queue_id = info.queue_id;
			s->sec_queue_depth = info.queue_depth;
			s->sec_max_sessions = info.max_sessions;
			s->sec_alg_count = popcount64(info.alg_mask);
		}
		close(fd);
	}

	FILE *fp = fopen(zc_rel_path("/sys/kernel/debug/zx279133-ipsec/stats", rel, sizeof(rel)), "r");
	if (fp) {
		char line[256];
		while (fgets(line, sizeof(line), fp)) {
			if (strstr(line, "kat_selftest") && strstr(line, "PASSED")) {
				s->sec_kat_passed = true;
				break;
			}
		}
		fclose(fp);
	}
}

static void collect_snapshot(struct npu_snapshot *s)
{
	int fd;

	memset(s, 0, sizeof(*s));
	s->running_slot = read_running_slot();
	s->npu_drv = path_exists("/sys/module/npu") || path_exists("/sys/firmware/zx279133");
	s->fnoffload_drv = path_exists("/sys/module/fnoffload");
	s->tun_xdp_drv = path_exists("/sys/module/npu_tun") ||
			 path_exists("/sys/devices/platform/soc/19000000.ethernet/npu_tun") ||
			 path_exists("/sys/devices/platform/19000000.ethernet/npu_tun");
	s->dsa_switch = path_exists("/sys/module/zx279133_rtl8372n");

	read_flowtable_summary(s);
	read_sec_state(s);
	read_pvt_sensor(&s->temp_mc, &s->has_temp, &s->vdd_mv, &s->has_vdd);
	s->has_cpufreq = read_long_file("/sys/devices/system/cpu/cpufreq/policy0/scaling_cur_freq",
					&s->cpu_khz);
	read_line_trimmed("/sys/devices/system/cpu/cpufreq/policy0/scaling_governor",
			  s->cpu_gov, sizeof(s->cpu_gov));

	fd = zc_npu_ctl_open(false);
	if (fd < 0)
		return;
	s->ctl_ok = true;

	/* 1. Active hardware flows (ZCAM + DDR) */
	struct zte_npu_flow_record *recs = calloc(ZTE_NPU_CTL_MAX_FLOWS_BATCH, sizeof(*recs));
	if (recs) {
		struct zte_npu_flows_req freq;
		memset(&freq, 0, sizeof(freq));
		freq.version = ZTE_NPU_CTL_VERSION;
		freq.max_records = ZTE_NPU_CTL_MAX_FLOWS_BATCH;
		freq.records_ptr = (uint64_t)(uintptr_t)recs;
		if (zc_npu_ctl_ioctl(fd, ZTE_NPU_CTL_IOC_DUMP_FLOWS, &freq) == 0) {
			s->flows_ok = true;
			s->total_zcam = freq.total_zcam;
			s->total_ddr = freq.total_ddr;
			s->dumped_flows = freq.count;
			uint32_t lim = freq.count;
			if (lim > ZTE_NPU_CTL_MAX_FLOWS_BATCH)
				lim = ZTE_NPU_CTL_MAX_FLOWS_BATCH;
			for (uint32_t i = 0; i < lim; i++) {
				uint32_t fl = recs[i].flags;
				if (fl & ZTE_NPU_FLOW_F_UPSTREAM)
					s->upstream_flows++;
				else
					s->downstream_flows++;
				if (fl & ZTE_NPU_FLOW_F_POLICE_SET)
					s->policed_flows++;
				if (fl & ZTE_NPU_FLOW_F_HAS_STAT) {
					s->active_packets += recs[i].packets;
					s->active_bytes += recs[i].bytes;
				}
			}
		}
		free(recs);
	}

	/* 2. QoS status & feature flags */
	struct zte_npu_qos_status *qst = calloc(1, sizeof(*qst));
	if (qst) {
		qst->version = ZTE_NPU_CTL_VERSION;
		if (zc_npu_ctl_ioctl(fd, ZTE_NPU_CTL_IOC_GET_QOS_STATUS, qst) == 0) {
			s->qos_ok = true;
			s->qos_flags = qst->flags;
			s->seddr_mb = qst->seddr_mb;
			s->plcr_buckets = qst->plcr_buckets;
			s->shaper_count = qst->shaper_count;
			if (s->shaper_count > ZTE_NPU_QOS_MAX_SHAPERS)
				s->shaper_count = ZTE_NPU_QOS_MAX_SHAPERS;
			s->sched_count = qst->sched_count;
			memcpy(s->shapers, qst->shapers,
			       s->shaper_count * sizeof(s->shapers[0]));
		}
		free(qst);
	}

	/* 3. QoS telemetry (monotonic HW byte counters & RED queue depth) */
	struct zte_npu_qos_telemetry telem;
	memset(&telem, 0, sizeof(telem));
	telem.version = ZTE_NPU_CTL_VERSION;
	if (zc_npu_ctl_ioctl(fd, ZTE_NPU_CTL_IOC_GET_QOS_TELEMETRY, &telem) == 0) {
		s->telem_ok = true;
		s->telem_flags = telem.flags;
		s->ul_tx_bytes = telem.ul_tx_bytes;
		s->dl_tx_bytes = telem.dl_tx_bytes;
		s->usch_red_qlen_max = telem.usch_red_qlen_max;
		s->ssch_red_qlen_max = telem.ssch_red_qlen_max;
		s->plcr_active_buckets = telem.plcr_active_buckets;
		s->plcr_max_buckets = telem.plcr_max_buckets;
		s->rx_sqm_port_hints = telem.rx_sqm_port_hints;
	}

	/* 4. Smart SQM v5 snapshot */
	struct zte_npu_sqm_snap_req *snap = calloc(1, sizeof(*snap));
	if (snap) {
		snap->version = ZTE_NPU_CTL_VERSION;
		if (zc_npu_ctl_ioctl(fd, ZTE_NPU_CTL_IOC_SQM_SNAP, snap) == 0) {
			s->sqm_ok = true;
			s->sqm_policy_enabled = snap->enabled;
			s->sqm_sensitivity = snap->sensitivity;
			s->sqm_active_probes = snap->active_probes;
			s->sqm_probes_max = snap->probes_max;
			s->sqm_learned_ports = snap->learned_ports;
			s->sqm_active_p2p_clients = snap->active_p2p_clients;
			s->sqm_flow_caps = snap->flow_caps;
			s->sqm_cap_buckets = snap->cap_buckets;
			s->sqm_cap_buckets_max = snap->cap_buckets_max;
			s->sqm_port_hw_hits = snap->port_hw_hits;
			snprintf(s->sqm_wan_dev, sizeof(s->sqm_wan_dev), "%.*s",
				 (int)(sizeof(s->sqm_wan_dev) - 1U), snap->wan_dev);
			memcpy(s->sqm_queues, snap->queues, sizeof(s->sqm_queues));
		}
		free(snap);
	}

	/* 5. Per-client HW rate limits */
	struct zte_npu_clients_resp *cresp = calloc(1, sizeof(*cresp));
	if (cresp) {
		cresp->version = ZTE_NPU_CTL_VERSION;
		if (zc_npu_ctl_ioctl(fd, ZTE_NPU_CTL_IOC_GET_CLIENTS, cresp) == 0) {
			s->clients_ok = true;
			s->client_limits_count = cresp->count;
			s->client_limits_cap = cresp->capacity;
		}
		free(cresp);
	}

	zc_npu_ctl_close(fd);
}

static void emit_json(const struct npu_snapshot *s)
{
	struct zc_buf b;
	uint32_t total_flows = s->total_zcam + s->total_ddr;
	bool sqm_hw = (s->qos_flags & ZTE_NPU_QOS_F_SQM_ENABLED) != 0;
	bool queue_split = (s->qos_flags & ZTE_NPU_QOS_F_QUEUE_SPLIT) != 0;
	bool police = (s->qos_flags & ZTE_NPU_QOS_F_POLICE_ENABLED) != 0;
	bool mac_lim = (s->qos_flags & ZTE_NPU_QOS_F_MAC_LIMIT_ENABLED) != 0;
	bool nat66 = (s->qos_flags & ZTE_NPU_QOS_F_NAT66_ENABLED) != 0;
	bool p4in6 = (s->qos_flags & ZTE_NPU_QOS_F_4IN6_PPPOE_ENABLED) != 0;

	zc_buf_init(&b, 4096);
	zc_buf_puts(&b, "{");
	zc_buf_printf(&b, "\"available\":%s,\"npu_drv\":%s,\"fnoffload\":%s,\"tun_xdp\":%s,\"dsa_switch\":%s,",
		      s->ctl_ok ? "true" : "false",
		      s->npu_drv ? "true" : "false",
		      (s->fnoffload_drv || s->flows_ok) ? "true" : "false",
		      s->tun_xdp_drv ? "true" : "false",
		      s->dsa_switch ? "true" : "false");
	zc_buf_printf(&b, "\"flowtable_hw\":%s,\"flowtable_status\":",
		      s->flowtable_hw_proc ? "true" : "false");
	zc_buf_json_str(&b, s->flowtable_status);

	zc_buf_printf(&b, ",\"flows\":{\"ok\":%s,\"total\":%u,\"zcam\":%u,\"ddr\":%u,"
			  "\"dumped\":%u,\"upstream\":%u,\"downstream\":%u,\"policed\":%u,"
			  "\"packets\":%llu,\"bytes\":%llu}",
		      s->flows_ok ? "true" : "false",
		      total_flows, s->total_zcam, s->total_ddr,
		      s->dumped_flows, s->upstream_flows, s->downstream_flows,
		      s->policed_flows, (unsigned long long)s->active_packets,
		      (unsigned long long)s->active_bytes);

	zc_buf_printf(&b, ",\"qos\":{\"ok\":%s,\"sqm_hw\":%s,\"queue_split\":%s,"
			  "\"police\":%s,\"mac_limits\":%s,\"nat66\":%s,\"4in6_pppoe\":%s,"
			  "\"seddr_mb\":%u,\"plcr_buckets\":%u,\"shaper_count\":%u,\"sched_count\":%u,"
			  "\"shapers\":[",
		      s->qos_ok ? "true" : "false",
		      sqm_hw ? "true" : "false",
		      queue_split ? "true" : "false",
		      police ? "true" : "false",
		      mac_lim ? "true" : "false",
		      nat66 ? "true" : "false",
		      p4in6 ? "true" : "false",
		      s->seddr_mb, s->plcr_buckets, s->shaper_count, s->sched_count);
	for (uint32_t i = 0; i < s->shaper_count; i++) {
		const struct zte_npu_qos_shaper_entry *sh = &s->shapers[i];
		if (i > 0)
			zc_buf_puts(&b, ",");
		zc_buf_puts(&b, "{\"ifname\":");
		zc_buf_json_str(&b, sh->ifname);
		zc_buf_printf(&b, ",\"queue\":%u,\"rate_kbps\":%u,\"applied\":%s}",
			      (unsigned int)sh->queue, sh->rate_kbps,
			      sh->applied ? "true" : "false");
	}
	zc_buf_puts(&b, "]}");

	zc_buf_printf(&b, ",\"telemetry\":{\"ok\":%s,\"hw_ready\":%s,\"red_valid\":%s,"
			  "\"ul_tx_bytes\":%llu,\"dl_tx_bytes\":%llu,"
			  "\"total_tx_bytes\":%llu,\"usch_red_qlen_max\":%u,"
			  "\"ssch_red_qlen_max\":%u,\"plcr_active\":%u,\"plcr_max\":%u,"
			  "\"rx_sqm_port_hints\":%llu}",
		      s->telem_ok ? "true" : "false",
		      (s->telem_flags & ZTE_NPU_QOS_TELEM_F_HW_READY) ? "true" : "false",
		      (s->telem_flags & ZTE_NPU_QOS_TELEM_F_RED_VALID) ? "true" : "false",
		      (unsigned long long)s->ul_tx_bytes,
		      (unsigned long long)s->dl_tx_bytes,
		      (unsigned long long)(s->ul_tx_bytes + s->dl_tx_bytes),
		      s->usch_red_qlen_max, s->ssch_red_qlen_max,
		      s->plcr_active_buckets, s->plcr_max_buckets,
		      (unsigned long long)s->rx_sqm_port_hints);

	zc_buf_printf(&b, ",\"sqm\":{\"ok\":%s,\"enabled\":%s,\"sensitivity\":%u,"
			  "\"active_probes\":%d,\"probes_max\":%u,\"learned_ports\":%u,"
			  "\"active_p2p_clients\":%u,\"flow_caps\":%u,"
			  "\"cap_buckets\":%u,\"cap_buckets_max\":%u,"
			  "\"port_hw_hits\":%llu,\"wan_dev\":",
		      s->sqm_ok ? "true" : "false",
		      s->sqm_policy_enabled ? "true" : "false",
		      (unsigned int)s->sqm_sensitivity,
		      s->sqm_active_probes, s->sqm_probes_max,
		      s->sqm_learned_ports, s->sqm_active_p2p_clients,
		      s->sqm_flow_caps, s->sqm_cap_buckets, s->sqm_cap_buckets_max,
		      (unsigned long long)s->sqm_port_hw_hits);
	zc_buf_json_str(&b, s->sqm_wan_dev);
	zc_buf_puts(&b, ",\"queues\":[");
	for (int q = 0; q < 8; q++) {
		if (q > 0)
			zc_buf_puts(&b, ",");
		zc_buf_printf(&b, "{\"q\":%d,\"flows\":%d,\"pkts\":%llu,\"bytes\":%llu}",
			      q, (int)s->sqm_queues[q].flows,
			      (unsigned long long)s->sqm_queues[q].pkts,
			      (unsigned long long)s->sqm_queues[q].bytes);
	}
	zc_buf_puts(&b, "]}");

	zc_buf_printf(&b, ",\"client_limits\":{\"ok\":%s,\"count\":%u,\"capacity\":%u}",
		      s->clients_ok ? "true" : "false",
		      s->client_limits_count, s->client_limits_cap);

	zc_buf_printf(&b, ",\"sec\":{\"ok\":%s,\"devcrypto\":%s,\"ktls\":%s,\"kat_passed\":%s,"
			  "\"queue_id\":%u,\"queue_depth\":%u,\"max_sessions\":%u,\"alg_count\":%u}",
		      s->sec_ok ? "true" : "false",
		      s->devcrypto_ready ? "true" : "false",
		      s->ktls_ready ? "true" : "false",
		      s->sec_kat_passed ? "true" : "false",
		      s->sec_queue_id, s->sec_queue_depth,
		      s->sec_max_sessions, s->sec_alg_count);

	zc_buf_puts(&b, ",\"soc\":{");
	if (s->has_temp)
		zc_buf_printf(&b, "\"temp_mc\":%ld,", s->temp_mc);
	else
		zc_buf_puts(&b, "\"temp_mc\":null,");
	if (s->has_vdd)
		zc_buf_printf(&b, "\"vdd_mv\":%ld,", s->vdd_mv);
	else
		zc_buf_puts(&b, "\"vdd_mv\":null,");
	if (s->has_cpufreq)
		zc_buf_printf(&b, "\"cpu_khz\":%ld,", s->cpu_khz);
	else
		zc_buf_puts(&b, "\"cpu_khz\":null,");
	zc_buf_puts(&b, "\"cpu_gov\":");
	zc_buf_json_str(&b, s->cpu_gov);
	zc_buf_printf(&b, ",\"slot\":%d}}\n", s->running_slot);

	if (!b.oom && b.data)
		fputs(b.data, stdout);
	zc_buf_free(&b);
}

static void emit_cpuusage(const struct npu_snapshot *s)
{
	int cpu = sample_cpu_percent();
	uint32_t total = s->total_zcam + s->total_ddr;
	bool sqm_on = (s->sqm_ok && s->sqm_policy_enabled) ||
		      ((s->qos_flags & ZTE_NPU_QOS_F_SQM_ENABLED) != 0);

	if (cpu >= 0)
		printf("CPU: %d%%", cpu);
	else
		printf("CPU: -");

	if (s->ctl_ok) {
		printf(" | NPU: %u flows (ZCAM:%u DDR:%u) | SQM: %s",
		       total, s->total_zcam, s->total_ddr,
		       sqm_on ? "ON" : "OFF");
	}
	if (s->sec_ok)
		printf(" | SEC: HW");
	if (s->has_temp)
		printf(" | %.1f°C", (double)s->temp_mc / 1000.0);
	putchar('\n');
}

int main(int argc, char **argv)
{
	struct npu_snapshot snap;
	bool mode_cpuusage = false;

	for (int i = 1; i < argc; i++) {
		if (!strcmp(argv[i], "--cpuusage")) {
			mode_cpuusage = true;
		} else if (!strcmp(argv[i], "--json")) {
			mode_cpuusage = false;
		} else if (!strcmp(argv[i], "-h") || !strcmp(argv[i], "--help")) {
			puts("Usage: zte-npu-stat [--json | --cpuusage]");
			return 0;
		} else {
			fprintf(stderr, "zte-npu-stat: unknown option '%s'\n", argv[i]);
			return 2;
		}
	}

	collect_snapshot(&snap);
	if (mode_cpuusage)
		emit_cpuusage(&snap);
	else
		emit_json(&snap);
	return 0;
}
