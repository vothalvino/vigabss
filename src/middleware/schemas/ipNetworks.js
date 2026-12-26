// Validation schema: networks an organization registers by hand
const createIpNetwork = {
  cidr: { required: true, type: 'string', max: 50 },
  name: { type: 'string', max: 100 },
};

module.exports = { createIpNetwork };
