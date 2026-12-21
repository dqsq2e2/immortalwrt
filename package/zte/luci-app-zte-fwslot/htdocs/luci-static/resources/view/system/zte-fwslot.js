'use strict';
'require view';
'require rpc';
'require ui';

var callInfo = rpc.declare({
	object: 'luci.zte-fwslot',
	method: 'info',
	expect: { '': {} }
});

var callSwitch = rpc.declare({
	object: 'luci.zte-fwslot',
	method: 'switch',
	params: [ 'reboot', 'slot', 'serial' ],
	expect: { '': {} }
});

var callSetUpgradeTarget = rpc.declare({
	object: 'luci.zte-fwslot',
	method: 'set_upgrade_target',
	params: [ 'target' ],
	expect: { '': {} }
});

/* ZWRT, ImmortalWrt, LEDE and OpenWrt images carry their name in the version, the vendor firmware does not. */
function isOpenWrtVersion(version) {
	return /^(ZWRT|LEDE|\w*Wrt)\b/i.test(version || '');
}

function isVendorSlot(slot) {
	return !!(slot && slot.valid && !isOpenWrtVersion(slot.version));
}

function systemName(version) {
	var m = /^(ZWRT|LEDE|\w*Wrt)\b/i.exec(version || '');

	return m ? m[1] : _('Vendor firmware');
}

function resolveUpgradeTarget(mode, info) {
	var slots = info.slots || [];
	var running = info.running;
	var other = (running === 0 || running === 1) ? (running ^ 1) : -1;
	var otherSlot = (other >= 0) ? slots.filter(function(s) { return s.slot === other; })[0] : null;
	var target = -1;

	if (mode === 'slot0')
		target = 0;
	else if (mode === 'slot1')
		target = 1;
	else if (mode === 'inactive')
		target = other;
	else
		target = (otherSlot && isVendorSlot(otherSlot)) ? running : other;

	var targetSlot = (target >= 0) ? slots.filter(function(s) { return s.slot === target; })[0] : null;
	var altSlot = (target >= 0) ? slots.filter(function(s) { return s.slot === (target ^ 1); })[0] : null;

	return {
		mode: mode,
		target: target,
		targetSlot: targetSlot,
		altSlot: altSlot,
		inPlace: (target >= 0 && target === running),
		overwritesVendor: isVendorSlot(targetSlot),
		protectsVendor: isVendorSlot(altSlot)
	};
}

function slotShortLabel(slot) {
	if (!slot || !slot.valid)
		return _('Slot %d (Empty)').format(slot ? slot.slot : 0);

	return _('Slot %d (%s)').format(slot.slot, systemName(slot.version));
}

function makeBadge(text, tone) {
	var styles = {
		green: 'background:rgba(34,197,94,0.14);color:#15803d;border:1px solid rgba(34,197,94,0.32);',
		blue: 'background:rgba(59,130,246,0.13);color:#1d4ed8;border:1px solid rgba(59,130,246,0.30);',
		red: 'background:rgba(239,68,68,0.14);color:#b91c1c;border:1px solid rgba(239,68,68,0.35);',
		muted: 'background:rgba(148,163,184,0.16);color:inherit;border:1px solid rgba(148,163,184,0.32);'
	};

	return E('span', {
		'class': 'zte-fwslot-badge zte-fwslot-badge-' + (tone || 'muted'),
		'style': 'display:inline-flex;align-items:center;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:500;line-height:1.4;white-space:nowrap;margin:2px 6px 2px 0;' + (styles[tone] || styles.muted)
	}, text);
}

return view.extend({
	load: function() {
		return callInfo().catch(function(err) {
			return { error: (err && err.message) ? err.message : String(err || _('unsupported device')) };
		});
	},

	handleSwitch: function(other) {
		ui.showModal(_('Switch firmware slot'), [
			E('p', _('The router checks the firmware in slot %d (%s). If it is intact, the router restarts into it. Nothing is erased.')
				.format(other.slot, other.version)),
			E('p', _('The web interface of that system may be at a different address.')),
			E('div', { 'class': 'button-row' }, [
				E('button', {
					'type': 'button',
					'class': 'btn cbi-button cbi-button-neutral',
					'click': ui.hideModal
				}, _('Cancel')),
				E('button', {
					'type': 'button',
					'class': 'btn cbi-button cbi-button-negative important',
					'click': ui.createHandlerFn(this, 'doSwitch', other)
				}, _('Switch and reboot'))
			])
		], 'cbi-modal');
	},

	doSwitch: function(other) {
		ui.showModal(_('Switch firmware slot'), [
			E('p', { 'class': 'spinning' }, _('Checking the firmware…'))
		], 'cbi-modal');

		return callSwitch(true, other.slot, other.serial).then(function(res) {
			if (res.result !== 0) {
				ui.hideModal();
				ui.addNotification(null, E('p', _('The router did not switch: %s').format(res.message || _('unknown error'))), 'danger');
				return;
			}

			ui.showModal(_('Rebooting…'), [
				E('p', { 'class': 'spinning' }, _('The router is restarting into slot %d. This page does not reload by itself, because the other system may use a different address.').format(other.slot))
			], 'cbi-modal');
		}).catch(function(err) {
			ui.hideModal();
			ui.addNotification(null, E('p', _('The router did not switch: %s').format(err.message || err)), 'danger');
		});
	},

	handleSaveTarget: function(selectEl, info, refreshFn) {
		var mode = selectEl.value;
		var plan = resolveUpgradeTarget(mode, info);

		if (plan.overwritesVendor) {
			ui.showModal(_('Confirm overwriting vendor firmware slot?'), [
				E('p', { 'class': 'zte-fwslot-danger-text', 'style': 'font-weight:600;' },
					_('Slot %d currently holds the stock vendor firmware (%s).')
						.format(plan.target, plan.targetSlot.version)),
				E('p', _('Saving this will cause the next firmware flash to overwrite the vendor firmware in slot %d.')
					.format(plan.target)),
				E('div', { 'class': 'button-row' }, [
					E('button', {
						'type': 'button',
						'class': 'btn cbi-button cbi-button-neutral',
						'click': ui.hideModal
					}, _('Cancel')),
					E('button', {
						'type': 'button',
						'class': 'btn cbi-button cbi-button-negative important',
						'click': ui.createHandlerFn(this, 'doSaveTarget', mode, info, refreshFn)
					}, _('Save anyway'))
				])
			], 'cbi-modal');
			return;
		}

		return this.doSaveTarget(mode, info, refreshFn);
	},

	doSaveTarget: function(mode, info, refreshFn) {
		ui.hideModal();
		return callSetUpgradeTarget(mode).then(function(res) {
			if (!res || res.result !== 0) {
				ui.addNotification(null, E('p', _('Failed to save upgrade target setting: %s').format((res && res.message) || _('unknown error'))), 'danger');
				return;
			}
			info.upgrade_target = res.upgrade_target || mode;
			if (typeof refreshFn === 'function')
				refreshFn();
			ui.addTimeLimitedNotification(null, E('p', _('Firmware upgrade target slot setting saved.')), 3000, 'notice');
		}).catch(function(err) {
			ui.addNotification(null, E('p', _('Failed to save upgrade target setting: %s').format((err && err.message) || err)), 'danger');
		});
	},

	renderSlotStateBadges: function(s, info, savedPlan) {
		var badges = [];

		if (!s.valid) {
			badges.push(makeBadge(_('No firmware'), 'muted'));
		} else {
			if (s.slot === info.running)
				badges.push(makeBadge(_('Running'), 'green'));
			if (s.slot === info.next && s.slot !== info.running)
				badges.push(makeBadge(_('Starts next'), 'blue'));
			if (isVendorSlot(s) && savedPlan.target !== s.slot)
				badges.push(makeBadge(_('Protected'), 'green'));
		}

		if (savedPlan.target === s.slot) {
			badges.push(makeBadge(
				savedPlan.overwritesVendor ? _('Upgrade target (overwrites stock)') : _('Upgrade target'),
				savedPlan.overwritesVendor ? 'red' : 'blue'
			));
		}

		return badges.length ? badges : [ E('span', {}, '–') ];
	},

	render: function(info) {
		var self = this;
		var slots = info.slots || [];

		if (info.error || slots.length < 2)
			return E('div', { 'class': 'cbi-section' }, [
				E('h2', _('Firmware Slots')),
				E('p', { 'class': 'alert-message warning' },
					_('The firmware slots cannot be read: %s').format(info.error || _('no slot information')))
			]);

		var running = info.running;
		var other = slots.filter(function(s) { return s.slot !== running; })[0];
		var savedMode = info.upgrade_target || 'protect_vendor';
		var savedPlan = resolveUpgradeTarget(savedMode, info);

		var stateCells = {};
		var rows = slots.map(function(s) {
			var stateTd = E('td', { 'class': 'td', 'data-title': _('State') },
				self.renderSlotStateBadges(s, info, savedPlan));
			stateCells[s.slot] = stateTd;

			return E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td', 'data-title': _('Slot') }, String(s.slot)),
				E('td', { 'class': 'td', 'data-title': _('System') }, s.valid ? systemName(s.version) : '–'),
				E('td', { 'class': 'td', 'data-title': _('Version') }, s.valid ? s.version : '–'),
				E('td', { 'class': 'td', 'data-title': _('Serial') }, s.valid ? String(s.serial) : '–'),
				stateTd
			]);
		});

		var action;
		if (running < 0)
			action = E('p', { 'class': 'alert-message warning', 'style': 'margin-top:12px;' },
				_('The running slot is unknown, so switching is not available.'));
		else if (!other || !other.valid)
			action = E('p', { 'class': 'alert-message warning', 'style': 'margin-top:12px;' },
				_('The other slot holds no firmware.'));
		else
			action = E('div', { 'style': 'margin-top:14px;display:flex;justify-content:flex-end;' }, [
				E('button', {
					'type': 'button',
					'class': 'btn cbi-button cbi-button-action important',
					'click': ui.createHandlerFn(this, 'handleSwitch', other)
				}, _('Switch to slot %d (%s) and reboot').format(other.slot, systemName(other.version)))
			]);

		var slot0Obj = slots.filter(function(s) { return s.slot === 0; })[0];
		var slot1Obj = slots.filter(function(s) { return s.slot === 1; })[0];
		var selectEl = E('select', {
			'class': 'cbi-input-select',
			'id': 'zte-fwslot-upgrade-target',
			'style': 'min-width:240px;max-width:100%;'
		}, [
			E('option', { 'value': 'protect_vendor' }, _('Auto-protect vendor slot (Recommended)')),
			E('option', { 'value': 'inactive' }, _('Alternate inactive slot')),
			E('option', { 'value': 'slot0' }, slotShortLabel(slot0Obj)),
			E('option', { 'value': 'slot1' }, slotShortLabel(slot1Obj))
		]);
		selectEl.value = savedMode;

		var warnLine = E('div', {
			'class': 'zte-fwslot-danger-text',
			'style': 'display:none;margin-top:6px;font-size:12.5px;font-weight:500;'
		});

		var unsavedBadge = E('span', {
			'class': 'zte-fwslot-unsaved',
			'style': 'display:none;font-size:12px;font-weight:500;'
		}, _('Unsaved'));

		var updateHint = function() {
			var curPlan = resolveUpgradeTarget(selectEl.value, info);
			if (curPlan.overwritesVendor) {
				warnLine.textContent = _('Warning: Next flash will overwrite stock vendor firmware in slot %d.').format(curPlan.target);
				warnLine.style.display = '';
			} else {
				warnLine.textContent = '';
				warnLine.style.display = 'none';
			}
			unsavedBadge.style.display = (selectEl.value !== (info.upgrade_target || 'protect_vendor')) ? 'inline' : 'none';
		};
		updateHint();

		var refreshSavedState = function() {
			var newPlan = resolveUpgradeTarget(info.upgrade_target || 'protect_vendor', info);
			slots.forEach(function(s) {
				var td = stateCells[s.slot];
				if (!td)
					return;
				td.innerHTML = '';
				self.renderSlotStateBadges(s, info, newPlan).forEach(function(el) {
					td.appendChild(el);
				});
			});
			updateHint();
		};

		selectEl.addEventListener('change', updateHint);

		var styleEl = E('style', {},
			'.zte-fwslot-danger-text{color:#dc2626;}' +
			'.zte-fwslot-unsaved{color:#b45309;}' +
			'.zte-fwslot-target-row{display:flex;flex-wrap:wrap;align-items:center;gap:10px;}' +
			'html[data-darkmode="true"] .zte-fwslot-badge-green,[data-theme="dark"] .zte-fwslot-badge-green{color:#4ade80 !important;}' +
			'html[data-darkmode="true"] .zte-fwslot-badge-blue,[data-theme="dark"] .zte-fwslot-badge-blue{color:#60a5fa !important;}' +
			'html[data-darkmode="true"] .zte-fwslot-badge-red,[data-theme="dark"] .zte-fwslot-badge-red{color:#f87171 !important;}' +
			'html[data-darkmode="true"] .zte-fwslot-danger-text,[data-theme="dark"] .zte-fwslot-danger-text{color:#f87171 !important;}' +
			'html[data-darkmode="true"] .zte-fwslot-unsaved,[data-theme="dark"] .zte-fwslot-unsaved{color:#fbbf24 !important;}'
		);

		return E('div', { 'class': 'cbi-map' }, [
			styleEl,
			E('h2', _('Firmware Slots')),
			E('div', { 'class': 'cbi-section' }, [
				E('h3', _('Slot Status & Switching')),
				E('table', { 'class': 'table' }, [
					E('tr', { 'class': 'tr table-titles' }, [
						E('th', { 'class': 'th' }, _('Slot')),
						E('th', { 'class': 'th' }, _('System')),
						E('th', { 'class': 'th' }, _('Version')),
						E('th', { 'class': 'th' }, _('Serial')),
						E('th', { 'class': 'th' }, _('State'))
					])
				].concat(rows)),
				action
			]),
			E('div', { 'class': 'cbi-section' }, [
				E('h3', _('Firmware Upgrade Target Slot')),
				E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title', 'for': 'zte-fwslot-upgrade-target' }, _('Target Slot')),
					E('div', { 'class': 'cbi-value-field' }, [
						E('div', { 'class': 'zte-fwslot-target-row' }, [
							selectEl,
							E('button', {
								'type': 'button',
								'class': 'btn cbi-button cbi-button-save important',
								'click': ui.createHandlerFn(this, 'handleSaveTarget', selectEl, info, refreshSavedState)
							}, _('Save')),
							unsavedBadge
						]),
						warnLine
					])
				])
			])
		]);
	},

	handleSave: null,
	handleSaveApply: null,
	handleReset: null
});
