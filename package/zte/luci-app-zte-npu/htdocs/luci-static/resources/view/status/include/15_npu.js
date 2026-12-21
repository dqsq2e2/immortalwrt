'use strict';
'require baseclass';
'require rpc';

var callNpuStatus = rpc.declare({
	object: 'luci.zte_npu',
	method: 'status',
	expect: { '': {} }
});

var CSS_ID = 'zte-npu-overview-css-v3';
var prevRateSample = null;

function ensureStyle() {
	if (typeof document === 'undefined' || document.getElementById(CSS_ID))
		return;
	var st = document.createElement('style');
	st.id = CSS_ID;
	st.textContent = [
		'.znpu-ov { display:flex; flex-direction:column; gap:12px; padding:4px 0 2px; }',
		'.znpu-ov-head { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px 14px; padding-bottom:10px; border-bottom:1px solid var(--v-line, rgba(127,127,127,0.16)); }',
		'.znpu-ov-brand { display:flex; align-items:center; flex-wrap:wrap; gap:8px; }',
		'.znpu-dot { width:8px; height:8px; border-radius:50%; display:inline-block; flex:none; }',
		'.znpu-dot-ok { background:var(--v-ok, #0b7f6c); box-shadow:0 0 0 3px var(--v-ok-soft, rgba(11,127,108,0.14)); }',
		'.znpu-dot-warn { background:var(--v-warn, #b45309); box-shadow:0 0 0 3px var(--v-warn-soft, rgba(180,83,9,0.14)); }',
		'.znpu-dot-err { background:var(--v-err, #c42b2b); box-shadow:0 0 0 3px var(--v-err-soft, rgba(196,43,43,0.14)); }',
		'.znpu-dot-off { background:var(--v-text-3, #8a9099); }',
		'.znpu-ov-title { font-weight:700; font-size:13.5px; color:var(--v-text, inherit); }',
		'.znpu-ov-chips { display:inline-flex; align-items:center; flex-wrap:wrap; gap:5px; }',
		'.znpu-chip { display:inline-flex; align-items:center; padding:2px 7px; border-radius:999px; font-size:11.5px; font-weight:500; background:var(--v-surface-3, rgba(127,127,127,0.09)); border:1px solid var(--v-line, rgba(127,127,127,0.18)); color:var(--v-text-2, #6b7280); white-space:nowrap; }',
		'.znpu-link { font-size:12.5px; font-weight:600; color:var(--v-accent-text, #2563eb); text-decoration:none; white-space:nowrap; }',
		'.znpu-link:hover { text-decoration:underline; }',
		'.znpu-kpi-grid { display:grid; grid-template-columns:repeat(4, minmax(0, 1fr)); gap:10px; }',
		'@media (max-width: 1024px) { .znpu-kpi-grid { grid-template-columns:repeat(2, minmax(0, 1fr)); } }',
		'@media (max-width: 540px) { .znpu-kpi-grid { grid-template-columns:1fr; } }',
		'.znpu-kpi { display:flex; flex-direction:column; gap:5px; padding:11px 13px; border-radius:var(--v-r-md, 10px); background:var(--v-surface-3, rgba(127,127,127,0.06)); border:1px solid var(--v-line, rgba(127,127,127,0.16)); min-width:0; }',
		'.znpu-kpi-lbl { font-size:11.5px; font-weight:500; color:var(--v-text-2, #6b7280); display:flex; align-items:center; justify-content:space-between; gap:6px; }',
		'.znpu-kpi-val { font-size:15px; font-weight:700; color:var(--v-text, inherit); line-height:1.3; display:flex; align-items:center; gap:7px; flex-wrap:wrap; }',
		'.znpu-kpi-sub { font-size:11.5px; color:var(--v-text-2, #6b7280); line-height:1.45; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }',
		'.znpu-mono { font-family:var(--v-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace); font-variant-numeric:tabular-nums; }',
		'.znpu-qwrap { display:flex; flex-direction:column; gap:6px; padding-top:2px; }',
		'.znpu-qhd { font-size:11.5px; font-weight:600; color:var(--v-text-2, #6b7280); }',
		'.znpu-qgrid { display:grid; grid-template-columns:repeat(auto-fit, minmax(120px, 1fr)); gap:6px; width:100%; }',
		'.znpu-qcell { display:flex; justify-content:space-between; align-items:center; gap:6px; padding:5px 9px; border-radius:var(--v-r-sm, 7px); background:var(--v-surface-3, rgba(127,127,127,0.06)); border:1px solid var(--v-line, rgba(127,127,127,0.16)); font-size:12px; }',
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
	'Q0 实时', 'Q1 游戏', 'Q2 通讯', 'Q3 网页',
	'Q4 影音', 'Q5 缓冲', 'Q6 下载', 'Q7 P2P'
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

		/* Header strip: engine status + capability chips + SQM shortcut */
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

		var head = E('div', { 'class': 'znpu-ov-head' }, [
			E('div', { 'class': 'znpu-ov-brand' }, [
				dot(engineTone),
				E('span', { 'class': 'znpu-ov-title' }, engineText),
				engineFeats.length
					? E('div', { 'class': 'znpu-ov-chips' }, engineFeats.map(function(f) {
						return E('span', { 'class': 'znpu-chip' }, f);
					}))
					: ''
			]),
			E('a', {
				'class': 'znpu-link',
				'href': L.url('admin', 'network', 'zte-sqm', 'overview')
			}, _('Smart SQM') + ' →')
		]);

		/* KPI 1: Hardware Flows */
		var flowSub = 'ZCAM ' + zcamFlows + ' · DDR ' + ddrFlows +
			' · ↑' + Number(flows.upstream || 0) + ' / ↓' + Number(flows.downstream || 0) +
			(flows.policed ? (' · PLCR ' + flows.policed) : '');
		var kpiFlows = E('div', { 'class': 'znpu-kpi' }, [
			E('div', { 'class': 'znpu-kpi-lbl' }, _('HW Flows')),
			E('div', { 'class': 'znpu-kpi-val znpu-mono' }, String(totalFlows)),
			E('div', { 'class': 'znpu-kpi-sub znpu-mono', 'title': flowSub }, flowSub)
		]);

		/* KPI 2: Offload Rate & Cumulative */
		var rateVal = (ulRate !== null && dlRate !== null)
			? ('↓ ' + fmtRateBps(dlRate) + ' · ↑ ' + fmtRateBps(ulRate))
			: (telem.ok ? fmtBytes(telem.total_tx_bytes) : fmtBytes(flows.bytes));
		var rateSub = telem.ok
			? (_('Cumulative') + ' ↓ ' + fmtBytes(telem.dl_tx_bytes) + ' · ↑ ' + fmtBytes(telem.ul_tx_bytes))
			: (_('Active Flow Stats') + ': ' + Number(flows.packets || 0) + ' pkts');
		var kpiRate = E('div', { 'class': 'znpu-kpi' }, [
			E('div', { 'class': 'znpu-kpi-lbl' }, _('Offload Rate')),
			E('div', { 'class': 'znpu-kpi-val znpu-mono' }, rateVal),
			E('div', { 'class': 'znpu-kpi-sub znpu-mono', 'title': rateSub }, rateSub)
		]);

		/* KPI 3: Smart SQM / QoS */
		var sqmText = sqmActive
			? _('Smart SQM Active')
			: (qos.queue_split ? _('8Q Passthrough') : _('Hardware Passthrough'));
		var qosSubParts = [];
		if (!sqmActive)
			qosSubParts.push(_('8Q Ready'));
		if (plcrMax > 0)
			qosSubParts.push('PLCR ' + plcrAct + '/' + plcrMax);
		if (sqmActive && qos.shaper_count)
			qosSubParts.push(_('Shapers') + ' ' + qos.shaper_count);
		if (sqmActive && sqm.ok && sqm.flow_caps)
			qosSubParts.push(_('Caps') + ' ' + sqm.flow_caps);
		if (clim.ok && clim.count)
			qosSubParts.push(_('MAC Limits') + ' ' + clim.count + '/' + clim.capacity);
		var qosSub = qosSubParts.join(' · ') || '—';
		var kpiSqm = E('div', { 'class': 'znpu-kpi' }, [
			E('div', { 'class': 'znpu-kpi-lbl' }, _('Smart SQM')),
			E('div', { 'class': 'znpu-kpi-val' }, [
				dot(sqmActive ? 'ok' : 'off'),
				E('span', {}, sqmText)
			]),
			E('div', { 'class': 'znpu-kpi-sub znpu-mono', 'title': qosSub }, qosSub)
		]);

		/* KPI 4: BTTL Hardware Crypto */
		var secMain = sec.ok
			? ('BTTL SEC · ' + sec.alg_count + ' ' + _('algs'))
			: (sec.devcrypto ? '/dev/crypto' : _('Software'));
		var secSubParts = [];
		if (sec.devcrypto)
			secSubParts.push('/dev/crypto');
		if (sec.ktls)
			secSubParts.push('kTLS');
		if (sec.kat_passed)
			secSubParts.push(_('KAT Passed'));
		var secSub = secSubParts.join(' · ') || '—';
		var secTip = sec.ok
			? ('PD' + sec.queue_id + ' · ' + _('Depth') + ' ' + sec.queue_depth + ' · ' + _('Sessions') + ' ' + sec.max_sessions + (secSub !== '—' ? (' · ' + secSub) : ''))
			: secSub;
		var kpiSec = E('div', { 'class': 'znpu-kpi' }, [
			E('div', { 'class': 'znpu-kpi-lbl' }, _('Hardware Crypto Engine')),
			E('div', { 'class': 'znpu-kpi-val znpu-mono' }, [
				dot(sec.ok || sec.devcrypto ? 'ok' : 'off'),
				E('span', {}, secMain)
			]),
			E('div', { 'class': 'znpu-kpi-sub znpu-mono', 'title': secTip }, secSub)
		]);

		var blocks = [
			head,
			E('div', { 'class': 'znpu-kpi-grid' }, [ kpiFlows, kpiRate, kpiSqm, kpiSec ])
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
			blocks.push(E('div', { 'class': 'znpu-qwrap' }, [
				E('div', { 'class': 'znpu-qhd' }, _('Hardware Queues')),
				E('div', { 'class': 'znpu-qgrid' }, qCells)
			]));
		}

		return E('div', { 'class': 'znpu-ov' }, blocks);
	}
});
