'use strict';
'require baseclass';
'require rpc';

var callNpuStatus = rpc.declare({
	object: 'luci.zte_npu',
	method: 'status',
	expect: { '': {} }
});

var CSS_ID = 'zte-npu-overview-css-v1';
var prevRateSample = null;

function ensureStyle() {
	if (typeof document === 'undefined' || document.getElementById(CSS_ID))
		return;
	var st = document.createElement('style');
	st.id = CSS_ID;
	st.textContent = [
		'.znpu-wrap { --zn-bg: var(--v-surface-2, #ffffff); --zn-bg-alt: var(--v-surface-3, #f3f5f8); --zn-line: var(--v-line, rgba(15,23,42,0.12)); --zn-text: var(--v-text, #14171a); --zn-muted: var(--v-text-2, #5f666f); --zn-ok: var(--v-ok, #0b7f6c); --zn-ok-soft: var(--v-ok-soft, rgba(11,127,108,0.12)); --zn-warn: var(--v-warn, #b45309); --zn-warn-soft: var(--v-warn-soft, rgba(214,138,0,0.15)); --zn-err: var(--v-err, #c42b2b); --zn-err-soft: var(--v-err-soft, rgba(196,43,43,0.12)); --zn-info: var(--v-info, #1c64c4); --zn-info-soft: var(--v-info-soft, rgba(28,100,196,0.11)); --zn-accent: var(--v-accent-text, #2563eb); --zn-accent-soft: var(--v-accent-soft, rgba(37,99,235,0.11)); --zn-mono: var(--v-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace); color: var(--zn-text); }',
		':root[data-darkmode="true"] .znpu-wrap, body.dark .znpu-wrap { --zn-bg: var(--v-surface-2, #1b1d21); --zn-bg-alt: var(--v-surface-3, #22252a); --zn-line: var(--v-line, #262a2f); --zn-text: var(--v-text, #e8eaed); --zn-muted: var(--v-text-2, #a9afb7); --zn-ok: var(--v-ok, #2dd4bf); --zn-ok-soft: var(--v-ok-soft, rgba(45,212,191,0.12)); --zn-warn: var(--v-warn, #f5b84a); --zn-warn-soft: var(--v-warn-soft, rgba(245,184,74,0.13)); --zn-err: var(--v-err, #ff6b6b); --zn-err-soft: var(--v-err-soft, rgba(255,107,107,0.12)); --zn-info: var(--v-info, #6cb4ff); --zn-info-soft: var(--v-info-soft, rgba(108,180,255,0.12)); --zn-accent: var(--v-accent-text, #c8f031); --zn-accent-soft: var(--v-accent-soft, rgba(200,240,49,0.1)); }',
		'.znpu-head { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px; margin-bottom:12px; }',
		'.znpu-badges { display:flex; flex-wrap:wrap; gap:6px; align-items:center; }',
		'.znpu-pill { display:inline-flex; align-items:center; gap:5px; padding:3px 9px; border-radius:999px; font-size:11.5px; font-weight:600; line-height:1.35; border:1px solid transparent; }',
		'.znpu-pill-ok { color:var(--zn-ok); background:var(--zn-ok-soft); }',
		'.znpu-pill-warn { color:var(--zn-warn); background:var(--zn-warn-soft); }',
		'.znpu-pill-err { color:var(--zn-err); background:var(--zn-err-soft); }',
		'.znpu-pill-info { color:var(--zn-info); background:var(--zn-info-soft); }',
		'.znpu-pill-accent { color:var(--zn-accent); background:var(--zn-accent-soft); }',
		'.znpu-pill-muted { color:var(--zn-muted); background:var(--zn-bg-alt); border-color:var(--zn-line); }',
		'.znpu-dot { width:7px; height:7px; border-radius:50%; background:currentColor; display:inline-block; }',
		'.znpu-grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(215px, 1fr)); gap:10px; margin-bottom:12px; }',
		'.znpu-card { background:var(--zn-bg-alt); border:1px solid var(--zn-line); border-radius:8px; padding:11px 13px; display:flex; flex-direction:column; gap:5px; }',
		'.znpu-k { font-size:11.5px; font-weight:600; color:var(--zn-muted); display:flex; justify-content:space-between; align-items:center; gap:6px; }',
		'.znpu-v { font-size:16px; font-weight:700; font-family:var(--zn-mono); letter-spacing:-0.01em; line-height:1.3; }',
		'.znpu-sub { font-size:11.5px; color:var(--zn-muted); font-family:var(--zn-mono); line-height:1.45; }',
		'.znpu-bar { height:5px; width:100%; border-radius:999px; background:var(--zn-line); overflow:hidden; margin-top:2px; }',
		'.znpu-bar-fill { height:100%; border-radius:999px; background:var(--zn-ok); transition:width .25s ease; }',
		'.znpu-queues { display:grid; grid-template-columns:repeat(auto-fit, minmax(110px, 1fr)); gap:6px; margin-bottom:12px; }',
		'.znpu-q { background:var(--zn-bg-alt); border:1px solid var(--zn-line); border-radius:6px; padding:6px 8px; font-family:var(--zn-mono); font-size:11px; }',
		'.znpu-q-top { display:flex; justify-content:space-between; color:var(--zn-muted); margin-bottom:2px; }',
		'.znpu-q-val { font-weight:600; color:var(--zn-text); }',
		'.znpu-actions { display:flex; flex-wrap:wrap; gap:8px; align-items:center; justify-content:flex-end; }',
		'.znpu-link { display:inline-flex; align-items:center; gap:5px; padding:5px 11px; border-radius:6px; font-size:12px; font-weight:600; border:1px solid var(--zn-line); background:var(--zn-bg); color:var(--zn-text); text-decoration:none !important; }',
		'.znpu-link:hover { border-color:var(--zn-accent); color:var(--zn-accent); }'
	].join('\n');
	document.head.appendChild(st);
}

function fmtBytes(n) {
	var v = Number(n || 0);
	if (!isFinite(v) || v < 0)
		return '0 B';
	var units = [ 'B', 'KiB', 'MiB', 'GiB', 'TiB' ];
	var u = 0;
	while (v >= 1024 && u < units.length - 1) {
		v /= 1024;
		u++;
	}
	return (u === 0 ? String(Math.round(v)) : v.toFixed(v >= 100 ? 1 : 2)) + ' ' + units[u];
}

function fmtRateBps(bytesPerSec) {
	var bits = Number(bytesPerSec || 0) * 8;
	if (!isFinite(bits) || bits <= 0)
		return '0 bit/s';
	if (bits >= 1e9)
		return (bits / 1e9).toFixed(2) + ' Gbit/s';
	if (bits >= 1e6)
		return (bits / 1e6).toFixed(1) + ' Mbit/s';
	if (bits >= 1e3)
		return (bits / 1e3).toFixed(1) + ' Kbit/s';
	return Math.round(bits) + ' bit/s';
}

function pill(tone, text, dot) {
	var kids = [];
	if (dot)
		kids.push(E('span', { 'class': 'znpu-dot' }));
	kids.push(text);
	return E('span', { 'class': 'znpu-pill znpu-pill-' + tone }, kids);
}

var QUEUE_NAMES = [
	'Q0 实时', 'Q1 游戏', 'Q2 视频', 'Q3 网页',
	'Q4 默认', 'Q5 批量', 'Q6 下载', 'Q7 P2P'
];

return baseclass.extend({
	title: _('ZX279133 NPU Hardware Acceleration'),

	load: function() {
		ensureStyle();
		return L.resolveDefault(callNpuStatus(), { available: false });
	},

	render: function(d) {
		if (!d || typeof d !== 'object')
			d = { available: false };

		var flows = d.flows || {};
		var qos = d.qos || {};
		var telem = d.telemetry || {};
		var sqm = d.sqm || {};
		var sec = d.sec || {};
		var soc = d.soc || {};
		var clim = d.client_limits || {};

		var now = Date.now();
		var ulRate = null, dlRate = null;
		if (telem.ok && telem.hw_ready) {
			var curUl = Number(telem.ul_tx_bytes || 0);
			var curDl = Number(telem.dl_tx_bytes || 0);
			if (prevRateSample && now > prevRateSample.ts && (now - prevRateSample.ts) < 60000) {
				var dt = (now - prevRateSample.ts) / 1000.0;
				if (curUl >= prevRateSample.ul && curDl >= prevRateSample.dl && dt > 0.2) {
					ulRate = (curUl - prevRateSample.ul) / dt;
					dlRate = (curDl - prevRateSample.dl) / dt;
				}
			}
			prevRateSample = { ts: now, ul: curUl, dl: curDl };
		}

		var totalFlows = Number(flows.total || 0);
		var zcamFlows = Number(flows.zcam || 0);
		var ddrFlows = Number(flows.ddr || 0);
		var sqmActive = !!(sqm.enabled || qos.sqm_hw);
		var plcrAct = Number((telem.ok ? telem.plcr_active : sqm.cap_buckets) || 0);
		var plcrMax = Number((telem.ok && telem.plcr_max ? telem.plcr_max : qos.plcr_buckets) || 0);
		var plcrPct = (plcrMax > 0) ? Math.min(100, Math.round(plcrAct * 100 / plcrMax)) : 0;

		var badges = [
			pill(d.available && d.fnoffload ? 'ok' : (d.available ? 'warn' : 'err'),
				d.available ? _('ZFP V4.0 Active') : _('NPU Offline'), true)
		];
		if (d.flowtable_hw)
			badges.push(pill('info', _('Flowtable HW')));
		if (d.dsa_switch)
			badges.push(pill('accent', 'RTL8372N 5×2.5G'));
		if (d.tun_xdp)
			badges.push(pill('info', 'TUN-XDP'));
		if (qos.nat66)
			badges.push(pill('muted', 'NAT66'));
		if (qos['4in6_pppoe'])
			badges.push(pill('muted', '4in6-PPPoE'));
		if (typeof soc.slot === 'number' && soc.slot >= 0)
			badges.push(pill('ok', _('Slot') + ' ' + (soc.slot + 1)));

		var cards = [];

		/* Card 1: HW Flows */
		cards.push(E('div', { 'class': 'znpu-card' }, [
			E('div', { 'class': 'znpu-k' }, [
				E('span', {}, _('Hardware Offload Flows')),
				pill(flows.ok ? 'ok' : 'muted', flows.ok ? 'ZCAM+DDR' : '-')
			]),
			E('div', { 'class': 'znpu-v' }, String(totalFlows)),
			E('div', { 'class': 'znpu-sub' },
				'ZCAM ' + zcamFlows + ' · DDR ' + ddrFlows +
				' | ↑' + Number(flows.upstream || 0) + ' ↓' + Number(flows.downstream || 0) +
				(flows.policed ? (' · PLCR ' + flows.policed) : ''))
		]));

		/* Card 2: Offload Traffic & Rate */
		var txVal = (ulRate !== null && dlRate !== null)
			? ('↓ ' + fmtRateBps(dlRate) + ' / ↑ ' + fmtRateBps(ulRate))
			: (telem.ok ? fmtBytes(telem.total_tx_bytes) : fmtBytes(flows.bytes));
		var txSub = telem.ok
			? (_('Cumulative') + ': ↓' + fmtBytes(telem.dl_tx_bytes) + ' · ↑' + fmtBytes(telem.ul_tx_bytes))
			: (_('Active Flow Stats') + ': ' + Number(flows.packets || 0) + ' pkts · ' + fmtBytes(flows.bytes));
		cards.push(E('div', { 'class': 'znpu-card' }, [
			E('div', { 'class': 'znpu-k' }, [
				E('span', {}, _('NPU Offload Traffic')),
				pill(telem.hw_ready ? 'ok' : 'muted', telem.hw_ready ? _('HW Counter') : _('Flow Stat'))
			]),
			E('div', { 'class': 'znpu-v', 'style': 'font-size:14px;' }, txVal),
			E('div', { 'class': 'znpu-sub' }, txSub)
		]));

		/* Card 3: NPU Smart SQM v5 & QoS */
		var sqmLabel = sqmActive ? _('Active (Smart SQM v5)') : (qos.queue_split ? _('8Q Passthrough') : _('Idle'));
		var qosSubParts = [];
		if (plcrMax > 0)
			qosSubParts.push('PLCR ' + plcrAct + '/' + plcrMax);
		if (qos.seddr_mb)
			qosSubParts.push('SE-DDR ' + qos.seddr_mb + ' MiB');
		if (qos.shaper_count)
			qosSubParts.push(_('Shapers') + ' ' + qos.shaper_count);
		if (sqm.ok && sqm.flow_caps)
			qosSubParts.push(_('Caps') + ' ' + sqm.flow_caps);
		if (clim.ok && clim.count)
			qosSubParts.push(_('MAC Limits') + ' ' + clim.count + '/' + clim.capacity);
		cards.push(E('div', { 'class': 'znpu-card' }, [
			E('div', { 'class': 'znpu-k' }, [
				E('span', {}, _('NPU QoS / Smart SQM')),
				pill(sqmActive ? 'ok' : 'muted', sqmActive ? _('ON') : _('PASS'))
			]),
			E('div', { 'class': 'znpu-v', 'style': 'font-size:14px;' }, sqmLabel),
			E('div', { 'class': 'znpu-sub' }, qosSubParts.length ? qosSubParts.join(' · ') : _('Hardware 8-queue DRR/SP ready')),
			plcrMax > 0 ? E('div', { 'class': 'znpu-bar' }, [
				E('div', { 'class': 'znpu-bar-fill', 'style': 'width:' + Math.max(plcrAct > 0 ? 4 : 0, plcrPct) + '%;' })
			]) : ''
		]));

		/* Card 4: BTTL SEC Hardware Crypto */
		var secMain = sec.ok
			? ('BTTL SEC PD' + sec.queue_id + ' · ' + sec.alg_count + ' ' + _('algs'))
			: (sec.devcrypto ? '/dev/crypto' : _('Software'));
		var secSub = [];
		if (sec.ok) {
			secSub.push(_('Depth') + ' ' + sec.queue_depth);
			secSub.push(_('Sessions') + ' ' + sec.max_sessions);
		}
		if (sec.devcrypto)
			secSub.push('/dev/crypto');
		if (sec.ktls)
			secSub.push('kTLS');
		if (sec.kat_passed)
			secSub.push('KAT PASS');
		cards.push(E('div', { 'class': 'znpu-card' }, [
			E('div', { 'class': 'znpu-k' }, [
				E('span', {}, _('Hardware Crypto Engine')),
				pill(sec.ok ? 'ok' : 'warn', sec.ok ? 'BTTL SEC' : _('SW'))
			]),
			E('div', { 'class': 'znpu-v', 'style': 'font-size:14px;' }, secMain),
			E('div', { 'class': 'znpu-sub' }, secSub.length ? secSub.join(' · ') : '-')
		]));

		/* Card 5: SoC PVT & CPUFreq */
		var hasTemp = (soc.temp_mc !== null && soc.temp_mc !== undefined);
		var tempC = hasTemp ? (Number(soc.temp_mc) / 1000.0) : null;
		var tempTone = !hasTemp ? 'muted' : (tempC >= 80 ? 'err' : (tempC >= 70 ? 'warn' : 'ok'));
		var freqMhz = (soc.cpu_khz !== null && soc.cpu_khz !== undefined) ? Math.round(Number(soc.cpu_khz) / 1000) : null;
		var socMain = hasTemp ? (tempC.toFixed(1) + ' °C') : (freqMhz ? (freqMhz + ' MHz') : '-');
		var socSub = [];
		if (freqMhz)
			socSub.push('CPU ' + freqMhz + ' MHz' + (soc.cpu_gov ? (' (' + soc.cpu_gov + ')') : ''));
		if (soc.vdd_mv !== null && soc.vdd_mv !== undefined)
			socSub.push('VDD ' + (Number(soc.vdd_mv) / 1000.0).toFixed(3) + ' V');
		if (sqm.wan_dev)
			socSub.push('WAN ' + sqm.wan_dev);
		cards.push(E('div', { 'class': 'znpu-card' }, [
			E('div', { 'class': 'znpu-k' }, [
				E('span', {}, _('SoC PVT & Frequency')),
				pill(tempTone, hasTemp ? (tempC >= 80 ? _('Hot') : _('Normal')) : 'PVT')
			]),
			E('div', { 'class': 'znpu-v' }, socMain),
			E('div', { 'class': 'znpu-sub' }, socSub.length ? socSub.join(' · ') : '-')
		]));

		/* Optional 8-queue breakdown when SQM has traffic */
		var qNodes = [];
		var queues = Array.isArray(sqm.queues) ? sqm.queues : [];
		var hasQueueTraffic = queues.some(function(q) {
			return Number(q.flows || 0) > 0 || Number(q.bytes || 0) > 0;
		});
		if (sqm.ok && hasQueueTraffic) {
			qNodes = queues.map(function(q, idx) {
				return E('div', { 'class': 'znpu-q' }, [
					E('div', { 'class': 'znpu-q-top' }, [
						E('span', {}, QUEUE_NAMES[idx] || ('Q' + idx)),
						E('span', {}, String(Math.max(0, Number(q.flows || 0))) + 'f')
					]),
					E('div', { 'class': 'znpu-q-val' }, fmtBytes(q.bytes || 0))
				]);
			});
		}

		return E('div', { 'class': 'znpu-wrap' }, [
			E('div', { 'class': 'znpu-head' }, [
				E('div', { 'class': 'znpu-badges' }, badges),
				E('div', { 'class': 'znpu-actions' }, [
					E('a', { 'class': 'znpu-link', 'href': L.url('admin/network/zte-sqm') }, _('NPU Smart SQM')),
					E('a', { 'class': 'znpu-link', 'href': L.url('admin/network/zte-mesh') }, _('ZTE Mesh AC')),
					E('a', { 'class': 'znpu-link', 'href': L.url('admin/system/zte-fwslot') }, _('Firmware Slots'))
				])
			]),
			E('div', { 'class': 'znpu-grid' }, cards),
			qNodes.length ? E('div', { 'class': 'znpu-queues' }, qNodes) : ''
		]);
	}
});
