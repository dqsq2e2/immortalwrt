'use strict';
'require baseclass';

const zh = /^zh(?:[-_]|$)/i.test(
	(typeof document !== 'undefined' && document.documentElement.lang) || L.env.lang || ''
);

return baseclass.extend({
	trigger: zh ? '始终关闭（default-off）' : _('Always off (default-off)'),
	description: zh ? 'LED 始终保持关闭状态。' : _('The LED is always off.'),
	kernel: false,
	addFormOptions: function(s) {}
});
