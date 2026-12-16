// Validation schemas for the router controls (routes/routerControls.js)
const changeRouterWifi = {
  keys: { type: 'array', required: true },
  name: { type: 'string', maxLength: 32 },
  password: { type: 'string', maxLength: 63 },
};

const updateRouterFirmware = {
  firmware_version_id: { type: 'number', required: true, min: 1 },
};

module.exports = { changeRouterWifi, updateRouterFirmware };
