// Плагин сборки: кладёт быстрые команды (plugins/app-intents/PalIntents.swift) в iOS-проект
// и поднимает минимальную iOS приложения до 17 (нужно для App Intents с иконками).
const fs = require('fs');
const path = require('path');
const { withDangerousMod, withXcodeProject, IOSConfig } = require('expo/config-plugins');

const FILE = 'PalIntents.swift';
const MIN_IOS = '17.0';

function withPalIntents(config) {
  config = withDangerousMod(config, [
    'ios',
    async (c) => {
      const name = IOSConfig.XcodeUtils.getProjectName(c.modRequest.projectRoot);
      const src = path.join(c.modRequest.projectRoot, 'plugins', 'app-intents', FILE);
      const dest = path.join(c.modRequest.platformProjectRoot, name, FILE);
      fs.copyFileSync(src, dest);
      return c;
    },
  ]);

  config = withXcodeProject(config, (c) => {
    const name = IOSConfig.XcodeUtils.getProjectName(c.modRequest.projectRoot);
    const project = c.modResults;
    const filepath = `${name}/${FILE}`;
    if (!project.hasFile(filepath)) {
      IOSConfig.XcodeUtils.addBuildSourceFileToGroup({ filepath, groupName: name, project });
    }
    // только у самого приложения (у его конфигураций есть INFOPLIST_FILE)
    const configs = project.pbxXCBuildConfigurationSection();
    for (const cfg of Object.values(configs)) {
      if (typeof cfg === 'object' && cfg.buildSettings && cfg.buildSettings.INFOPLIST_FILE) {
        cfg.buildSettings.IPHONEOS_DEPLOYMENT_TARGET = MIN_IOS;
      }
    }
    return c;
  });

  return config;
}

module.exports = withPalIntents;
