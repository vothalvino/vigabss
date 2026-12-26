// Validation schema: trap source networks (install operator)
const createTrapSourceNetwork = {
  cidr:            { required: true, type: 'string', max: 18 },
  organization_id: { required: true, type: 'number', min: 1 },
};

module.exports = { createTrapSourceNetwork };
