const { withEntitlementsPlist } = require('expo/config-plugins');

/**
 * Reminders are planned on the phone itself; nothing is ever pushed to it
 * (docs/adr/0006). expo-notifications asks for the right to receive pushes all
 * the same, which would need a push key at Apple and a new signing profile.
 */
module.exports = (config) =>
  withEntitlementsPlist(config, (c) => {
    delete c.modResults['aps-environment'];
    return c;
  });
