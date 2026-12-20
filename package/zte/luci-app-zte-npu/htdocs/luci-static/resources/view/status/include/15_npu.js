'use strict';
'require baseclass';
'require rpc';

var callNpuStatus = rpc.declare({
	object: 'luci.zte_npu',
	method: 'status',
	expect: { '': {} }
});

var CSS_ID = 'zte-npu-overview-css-v2';
var prevRateSample = null;

function ensureStyle() {
	if (typeof document === 'undefined' || document.getElementById(CSS_ID))
		return;
	var st = document.createElement('style');
	st.id = CSS_ID;
	st.textContent = [
		'.znpu-val { display:inline-flex; align-items:center; flex-wrap:wrap; gap:6px 10px; }',
		'.znpu-dot { width:8px; height:8px; border-radius:50%; display:inline-block; flex:none; }',
		'.znpu-dot-ok { background:var(--v-ok, #0b7f6c); }',
		'.znpu-dot-warn { background:var(--v-warn, #b45309); }',
		'.znpu-dot-err { background:var(--v-err, #c42b2b); }',
		'.znpu-dot-off { background:var(--v-text-3, #8a9099); }',
		'.znpu-main { font-weight:600; color:var(--v-text, inherit); }',
		'.znpu-mono { font-family:var(--v-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace); font-variant-numeric:tabular-nums; }',
		'.znpu-meta { font-size:90%; color:var(--v-text-2, #6b7280); }',
		'.znpu-link { font-size:90%; font-weight:600; color:var(--v-accent-text, #2563eb); text-decoration:none; }',
		'.znpu-link:hover { text-decoration:underline; }',
		'.znpu-qgrid { display:grid; grid-template-columns:repeat(auto-fit, minmax(115px, 1fr)); gap:6px; width:100%; }',
		'.znpu-qcell { display:flex; justify-content:space-between; align-items:center; gap:6px; padding:4px 8px; border-radius:var(--v-r-sm, 6px); background:var(--v-surface-3, rgba(127,127,127,0.08)); border:1px solid var(--v-line, rgba(127,127,127,0.18)); font-size:85%; }',
		'.znpu-qk { color:var(--v-text-2, #6b7280); }',
		'.znpu-qv { font-weight:600; color:var(--v-text, inherit); }'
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

function dot(tone) {
	return E('span', { 'class': 'znpu-dot znpu-dot-' + tone });
}

var QUEUE_LABELS = [
	'Q0 实时', 'Q1 游戏', 'Q2 视频', 'Q3 网页',
	'Q4 默认', 'Q5 批量', 'Q6 下载', 'Q7 P2P'
];

return baseclass.extend({
	title: _('NPU Hardware Acceleration'),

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

		/* Row 1: Offload Engine */
		var engineFeats = [];
		if (d.flowtable_hw)
			engineFeats.push(_('Flowtable HW'));
		if (qos['4in6_pppoe'])
			engineFeats.push('4in6-PPPoE');
		if (d.tun_xdp)
			engineFeats.push('TUN-XDP');
		if (qos.nat66)
			engineFeats.push('NAT66');
		if (d.dsa_switch)
			engineFeats.push(_('5×2.5G Switch'));

		var engineTone = d.available && d.fnoffload ? 'ok' : (d.available ? 'warn' : 'err');
		var engineText = d.available
			? (d.fnoffload ? _('ZFP V4.0 Active') : _('ZFP V4.0 Standby'))
			: _('NPU Offline');
		var engineCell = E('div', { 'class': 'znpu-val' }, [
			dot(engineTone),
			E('span', { 'class': 'znpu-main' }, engineText),
			engineFeats.length ? E('span', { 'class': 'znpu-meta' }, engineFeats.join(' · ')) : ''
		]);

		/* Row 2: Hardware Flows */
		var flowDetail = 'ZCAM ' + zcamFlows + ' · DDR ' + ddrFlows +
			' · ↑' + Number(flows.upstream || 0) + ' / ↓' + Number(flows.downstream || 0) +
			(flows.policed ? (' · PLCR ' + flows.policed) : '');
		var flowCell = E('div', { 'class': 'znpu-val' }, [
			E('span', { 'class': 'znpu-main znpu-mono' }, String(totalFlows)),
			E('span', { 'class': 'znpu-meta znpu-mono' }, flowDetail)
		]);

		/* Row 3: Offload Throughput */
		var rateMain = (ulRate !== null && dlRate !== null)
			? ('↓ ' + fmtRateBps(dlRate) + ' · ↑ ' + fmtRateBps(ulRate))
			: (telem.ok ? fmtBytes(telem.total_tx_bytes) : fmtBytes(flows.bytes));
		var rateSub = telem.ok
			? (_('Cumulative') + ': ↓ ' + fmtBytes(telem.dl_tx_bytes) + ' · ↑ ' + fmtBytes(telem.ul_tx_bytes))
			: (_('Active Flow Stats') + ': ' + Number(flows.packets || 0) + ' pkts · ' + fmtBytes(flows.bytes));
		var rateCell = E('div', { 'class': 'znpu-val' }, [
			E('span', { 'class': 'znpu-main znpu-mono' }, rateMain),
			E('span', { 'class': 'znpu-meta znpu-mono' }, rateSub)
		]);

		/* Row 4: NPU QoS / Smart SQM */
		var sqmText = sqmActive
			? _('Active (Smart SQM v5)')
			: (qos.queue_split ? _('8Q Passthrough') : _('Hardware Passthrough'));
		var qosMeta = [];
		if (!sqmActive)
			qosMeta.push(_('Hardware 8-queue DRR/SP ready'));
		if (plcrMax > 0)
			qosMeta.push('PLCR ' + plcrAct + '/' + plcrMax);
		if (sqmActive && qos.shaper_count)
			qosMeta.push(_('Shapers') + ' ' + qos.shaper_count);
		if (sqmActive && sqm.ok && sqm.flow_caps)
			qosMeta.push(_('Caps') + ' ' + sqm.flow_caps);
		if (clim.ok && clim.count)
			qosMeta.push(_('MAC Limits') + ' ' + clim.count + '/' + clim.capacity);
		var qosCell = E('div', { 'class': 'znpu-val' }, [
			dot(sqmActive ? 'ok' : 'off'),
			E('span', { 'class': 'znpu-main' }, sqmText),
			qosMeta.length ? E('span', { 'class': 'znpu-meta znpu-mono' }, qosMeta.join(' · ')) : '',
			E('a', { 'class': 'znpu-link', 'href': L.url('admin', 'network', 'zte-sqm') }, _('Configure SQM') + ' →')
		]);

		/* Row 5 (conditional): Hardware Crypto */
		var secMain = sec.ok
			? ('BTTL SEC PD' + sec.queue_id + ' · ' + sec.alg_count + ' ' + _('algs'))
			: (sec.devcrypto ? '/dev/crypto' : _('Software'));
		var secMeta = [];
		if (sec.ok) {
			secMeta.push(_('Depth') + ' ' + sec.queue_depth);
			secMeta.push(_('Sessions') + ' ' + sec.max_sessions);
		}
		if (sec.devcrypto)
			secMeta.push('/dev/crypto');
		if (sec.ktls)
			secMeta.push('kTLS');
		if (sec.kat_passed)
			secMeta.push(_('KAT Passed'));
		var secCell = E('div', { 'class': 'znpu-val' }, [
			dot(sec.ok || sec.devcrypto ? 'ok' : 'off'),
			E('span', { 'class': 'znpu-main znpu-mono' }, secMain),
			secMeta.length ? E('span', { 'class': 'znpu-meta znpu-mono' }, secMeta.join(' · ')) : ''
		]);

		var fields = [
			_('Offload Engine'), engineCell,
			_('HW Flows'), flowCell,
			_('Offload Rate'), rateCell,
			_('NPU QoS / Smart SQM'), qosCell
		];

		if (sqmActive && Array.isArray(telem.queues) && telem.queues.length >= 8) {
			var qCells = [];
			for (var i = 0; i < 8; i++) {
				var q = telem.queues[i] || {};
				qCells.push(E('div', { 'class': 'znpu-qcell znpu-mono' }, [
					E('span', { 'class': 'znpu-qk' }, QUEUE_LABELS[i]),
					E('span', { 'class': 'znpu-qv' }, fmtBytes(q.bytes || 0))
				]));
			}
			fields.push(_('Hardware Queues'), E('div', { 'class': 'znpu-qgrid' }, qCells));
		}

		fields.push(_('Hardware Crypto Engine'), secCell);

		var table = E('table', { 'class': 'table' });
		for (var idx = 0; idx < fields.length; idx += 2) {
			table.appendChild(E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td left', 'width': '33%' }, [ fields[idx] ]),
				E('td', { 'class': 'td left' }, [ fields[idx + 1] ])
			]));
		}

		return table;
	}
});
