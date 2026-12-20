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

function slotLabel(slot) {
	if (!slot || !slot.valid)
		return _('Slot %d (Empty)').format(slot ? slot.slot : 0);

	return _('Slot %d (%s · %s)').format(slot.slot, systemName(slot.version), slot.version);
}

function makeBadge(text, tone) {
	var styles = {
		green: 'background:rgba(34,197,94,0.14);color:#15803d;border:1px solid rgba(34,197,94,0.32);',
		blue: 'background:rgba(59,130,246,0.13);color:#1d4ed8;border:1px solid rgba(59,130,246,0.30);',
		amber: 'background:rgba(245,158,11,0.16);color:#b45309;border:1px solid rgba(245,158,11,0.38);',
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

	buildPreviewBox: function(plan, info) {
		if (plan.target < 0) {
			return E('div', { 'class': 'alert-message warning', 'style': 'margin:12px 0 0 0;' }, [
				E('strong', _('Cannot resolve upgrade target slot')),
				E('div', { 'style': 'margin-top:4px;' },
					_('The running slot is unknown. Flashing via Backup / Flash Firmware will fall back to default behavior.'))
			]);
		}

		if (plan.overwritesVendor) {
			var immSlot = (info.running === 0 || info.running === 1) ? info.running : (plan.target ^ 1);
			return E('div', {
				'class': 'alert-message warning zte-fwslot-alert-danger',
				'style': 'margin:12px 0 0 0;border-left:4px solid #dc2626;background:rgba(239,68,68,0.09);padding:12px 14px;border-radius:8px;'
			}, [
				E('div', { 'style': 'font-weight:600;color:#dc2626;margin-bottom:4px;' },
					_('Warning: This target will overwrite the vendor firmware slot!')),
				E('div', { 'style': 'line-height:1.6;' },
					_('Next time you flash an image in System → Backup / Flash Firmware, it will overwrite slot %d (%s · %s). That vendor firmware will be permanently replaced. To keep the stock system intact, choose "Auto-protect vendor slot" or slot %d instead.')
						.format(plan.target, systemName(plan.targetSlot.version), plan.targetSlot.version, immSlot))
			]);
		}

		if (plan.inPlace) {
			var altName = (plan.altSlot && plan.altSlot.valid)
				? _('%s · %s').format(systemName(plan.altSlot.version), plan.altSlot.version)
				: _('Empty');
			return E('div', {
				'class': 'alert-message notice zte-fwslot-alert-safe',
				'style': 'margin:12px 0 0 0;border-left:4px solid #16a34a;background:rgba(34,197,94,0.09);padding:12px 14px;border-radius:8px;'
			}, [
				E('div', { 'style': 'font-weight:600;color:#15803d;margin-bottom:4px;' },
					plan.protectsVendor
						? _('Vendor slot protected (in-place upgrade)')
						: _('In-place upgrade of running slot')),
				E('div', { 'style': 'line-height:1.6;' },
					_('Next time you flash an image in System → Backup / Flash Firmware, it will upgrade slot %d (%s) in place. Before erasing, the fallback slot %d (%s) is CRC-verified and the old version header of slot %d is erased first so a power cut safely falls back to slot %d.')
						.format(
							plan.target,
							plan.targetSlot && plan.targetSlot.valid ? systemName(plan.targetSlot.version) : _('Current system'),
							plan.target ^ 1,
							altName,
							plan.target,
							plan.target ^ 1
						))
			]);
		}

		var curSlot = (info.running === 0 || info.running === 1)
			? (info.slots || []).filter(function(s) { return s.slot === info.running; })[0]
			: null;
		return E('div', {
			'class': 'alert-message notice zte-fwslot-alert-info',
			'style': 'margin:12px 0 0 0;border-left:4px solid #2563eb;background:rgba(59,130,246,0.08);padding:12px 14px;border-radius:8px;'
		}, [
			E('div', { 'style': 'font-weight:600;color:#1d4ed8;margin-bottom:4px;' },
				_('Inactive slot target')),
			E('div', { 'style': 'line-height:1.6;' },
				_('Next time you flash an image in System → Backup / Flash Firmware, it will write to slot %d (%s). The currently running slot %d (%s) remains untouched.')
					.format(
						plan.target,
						plan.targetSlot && plan.targetSlot.valid ? systemName(plan.targetSlot.version) : _('Empty'),
						info.running,
						curSlot && curSlot.valid ? systemName(curSlot.version) : _('Current system')
					))
		]);
	},

	handleSaveTarget: function(selectEl, info, refreshFn) {
		var mode = selectEl.value;
		var plan = resolveUpgradeTarget(mode, info);

		if (plan.overwritesVendor) {
			ui.showModal(_('Confirm overwriting vendor firmware slot?'), [
				E('p', { 'class': 'zte-fwslot-danger-text', 'style': 'font-weight:600;' },
					_('Slot %d currently holds the stock vendor firmware (%s).')
						.format(plan.target, plan.targetSlot.version)),
				E('p', _('If you save this setting, the next firmware flash in System → Backup / Flash Firmware will write to slot %d and permanently overwrite the vendor firmware.')
					.format(plan.target)),
				E('p', _('Recommended: cancel and keep "Auto-protect vendor slot" so the stock firmware stays preserved in slot %d.')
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
					}, _('Save anyway (allow overwriting vendor slot)'))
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
			ui.addNotification(null, E('p', _('Firmware upgrade target slot setting saved.')), 'info');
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
				savedPlan.overwritesVendor ? _('Next upgrade target (will overwrite stock!)') : _('Next upgrade target'),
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
			'style': 'min-width:300px;max-width:100%;'
		}, [
			E('option', { 'value': 'protect_vendor' },
				_('Auto-protect vendor slot (Recommended · upgrade ImmortalWRT slot in place)')),
			E('option', { 'value': 'inactive' },
				_('Alternate inactive slot (default A/B swap)')),
			E('option', { 'value': 'slot0' },
				_('Force flash %s').format(slotLabel(slot0Obj))),
			E('option', { 'value': 'slot1' },
				_('Force flash %s').format(slotLabel(slot1Obj)))
		]);
		selectEl.value = savedMode;

		var previewHost = E('div', { 'id': 'zte-fwslot-upgrade-preview' }, [
			this.buildPreviewBox(savedPlan, info)
		]);

		var unsavedBadge = E('span', {
			'class': 'zte-fwslot-unsaved',
			'style': 'display:none;margin-left:8px;font-size:12px;font-weight:500;'
		}, _('Unsaved change'));

		var updatePreview = function() {
			var curPlan = resolveUpgradeTarget(selectEl.value, info);
			previewHost.innerHTML = '';
			previewHost.appendChild(self.buildPreviewBox(curPlan, info));
			unsavedBadge.style.display = (selectEl.value !== (info.upgrade_target || 'protect_vendor')) ? 'inline' : 'none';
		};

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
			updatePreview();
		};

		selectEl.addEventListener('change', updatePreview);

		var compatHint = (info.supports_slot_flash === false)
			? E('div', {
				'class': 'alert-message notice',
				'style': 'margin-top:12px;font-size:12.5px;opacity:0.9;'
			}, _('Note: The currently installed zte-fwslot binary does not yet support --slot in-place flashing. Your preference is saved and will take effect after flashing a build containing the updated zte-fwslot binary (in-place upgrades are safely refused until then so the vendor slot is never overwritten by accident).'))
			: E('span');

		var styleEl = E('style', {},
			'.zte-fwslot-danger-text{color:#dc2626;}' +
			'.zte-fwslot-unsaved{color:#b45309;}' +
			'html[data-darkmode="true"] .zte-fwslot-badge-green,[data-theme="dark"] .zte-fwslot-badge-green{color:#4ade80 !important;}' +
			'html[data-darkmode="true"] .zte-fwslot-badge-blue,[data-theme="dark"] .zte-fwslot-badge-blue{color:#60a5fa !important;}' +
			'html[data-darkmode="true"] .zte-fwslot-badge-amber,[data-theme="dark"] .zte-fwslot-badge-amber{color:#fbbf24 !important;}' +
			'html[data-darkmode="true"] .zte-fwslot-badge-red,[data-theme="dark"] .zte-fwslot-badge-red{color:#f87171 !important;}' +
			'html[data-darkmode="true"] .zte-fwslot-alert-safe > div:first-child,[data-theme="dark"] .zte-fwslot-alert-safe > div:first-child{color:#4ade80 !important;}' +
			'html[data-darkmode="true"] .zte-fwslot-alert-info > div:first-child,[data-theme="dark"] .zte-fwslot-alert-info > div:first-child{color:#60a5fa !important;}' +
			'html[data-darkmode="true"] .zte-fwslot-alert-danger > div:first-child,[data-theme="dark"] .zte-fwslot-alert-danger > div:first-child{color:#f87171 !important;}' +
			'html[data-darkmode="true"] .zte-fwslot-danger-text,[data-theme="dark"] .zte-fwslot-danger-text{color:#f87171 !important;}' +
			'html[data-darkmode="true"] .zte-fwslot-unsaved,[data-theme="dark"] .zte-fwslot-unsaved{color:#fbbf24 !important;}'
		);

		return E('div', { 'class': 'cbi-map' }, [
			styleEl,
			E('h2', _('Firmware Slots')),
			E('div', { 'class': 'cbi-map-descr' },
				_('The router has two firmware slots. Each holds a complete system, for example this one and the vendor firmware. The router starts the slot that was installed or selected last. Switching erases nothing.')),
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
				E('div', { 'class': 'cbi-section-descr', 'style': 'margin-bottom:12px;' },
					_('Choose which slot System → Backup / Flash Firmware writes to. By default, the vendor firmware slot is automatically protected and upgrades overwrite the ImmortalWRT slot in place.')),
				E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title', 'for': 'zte-fwslot-upgrade-target' }, _('Target Slot Policy')),
					E('div', { 'class': 'cbi-value-field' }, [
						selectEl,
						unsavedBadge
					])
				]),
				previewHost,
				compatHint,
				E('div', { 'style': 'margin-top:14px;display:flex;justify-content:flex-end;' }, [
					E('button', {
						'type': 'button',
						'class': 'btn cbi-button cbi-button-save important',
						'click': ui.createHandlerFn(this, 'handleSaveTarget', selectEl, info, refreshSavedState)
					}, _('Save target slot setting'))
				])
			])
		]);
	},

	handleSave: null,
	handleSaveApply: null,
	handleReset: null
});
