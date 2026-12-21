'use strict';
'require zte-sqm.core as core';

/* Legacy route compat shim: admin/network/zte-sqm now uses firstchild -> zte-sqm/overview */
return core.createView('overview', {
	handleSave: null,
	handleSaveApply: null,
	handleReset: null
});
