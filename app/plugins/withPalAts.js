// http до ноута по адресу Tailscale (100.x).
// iOS игнорирует NSAllowsArbitraryLoads, если рядом есть NSAllowsLocalNetworking / ...ForMedia / ...InWebContent,
// а 100.x для iOS — не «локальная сеть». Поэтому оставляем только NSAllowsArbitraryLoads = true.
const { withInfoPlist } = require('expo/config-plugins');

module.exports = function withPalAts(config) {
  return withInfoPlist(config, (cfg) => {
    cfg.modResults.NSAppTransportSecurity = { NSAllowsArbitraryLoads: true };
    return cfg;
  });
};
