'use strict';
/**
 * Install Forge-style loaders (Forge, NeoForge) from their official installer.
 *
 *  - Legacy installers (≤ 1.12.2) carry the version json in install_profile.json
 *    ("versionInfo") plus the universal jar: we unpack them directly.
 *  - Modern installers (1.13+, NeoForge) run "processors" that patch the game
 *    jar, so we run the installer itself headless with --installClient against
 *    the shared game directory, using a Java runtime suitable for that version.
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const AdmZip = require('adm-zip');

async function installFromInstaller(core, { url, mcVersion, label, task }) {
  const { paths, net, versions, installer, java, platform } = core;
  const log = core.logger.scope('forge-installer');
  const tmpDir = core.paths.ensure(path.join(paths.tmp(), 'installers'));
  const jar = path.join(tmpDir, path.basename(new URL(url).pathname));
  task && task.update({ stage: 'loader', progress: null, detail: `${label}: installer` });
  await net.downloadFile(url, jar);

  const zip = new AdmZip(jar);
  const profileEntry = zip.getEntry('install_profile.json');
  if (!profileEntry) throw new Error('Invalid installer: install_profile.json missing');
  const profile = JSON.parse(profileEntry.getData().toString('utf8'));

  // ---- legacy format ----
  if (profile.versionInfo && profile.install) {
    const info = profile.versionInfo;
    const target = path.join(paths.libraries(), platform.mavenPath(profile.install.path));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const entry = zip.getEntry(profile.install.filePath);
    if (!entry) throw new Error(`Invalid installer: ${profile.install.filePath} missing`);
    fs.writeFileSync(target, entry.getData());
    // Pre-1.6 era libraries are often only on the Forge maven.
    for (const lib of info.libraries || []) {
      if (!lib.url && /^net\.minecraftforge:/.test(lib.name)) lib.url = 'https://maven.minecraftforge.net/';
    }
    versions.saveVersionJson(info);
    log.info(`installed legacy ${info.id}`);
    return info.id;
  }

  // ---- modern format: run the installer ----
  const versionEntry = zip.getEntry('version.json');
  const versionJson = versionEntry ? JSON.parse(versionEntry.getData().toString('utf8')) : null;
  const versionId = (versionJson && versionJson.id) || profile.version;
  if (!versionId) throw new Error('Invalid installer: no version id');

  // The installer expects the vanilla client and a launcher profile file.
  const vanilla = await installer.installVersion(mcVersion, { task });
  const gameDir = paths.game();
  const profilesFile = path.join(gameDir, 'launcher_profiles.json');
  if (!fs.existsSync(profilesFile)) fs.writeFileSync(profilesFile, JSON.stringify({ profiles: {}, selectedProfile: '', clientToken: '', authenticationDatabase: {} }, null, 2));

  task && task.update({ stage: 'java', progress: null, detail: '' });
  const jre = await java.resolveJava(vanilla, { task });
  const javaBin = jre.path.replace(/javaw(\.exe)?$/i, (m, ext) => `java${ext || ''}`);

  task && task.update({ stage: 'loader', progress: null, detail: `${label}: running installer` });
  await new Promise((resolve, reject) => {
    const proc = spawn(javaBin, ['-jar', jar, '--installClient', gameDir], { cwd: tmpDir, windowsHide: true });
    const tail = [];
    const onLine = (d) => {
      for (const line of String(d).split(/\r?\n/)) {
        if (!line.trim()) continue;
        tail.push(line);
        if (tail.length > 40) tail.shift();
        task && task.update({ detail: `${label}: ${line.slice(0, 120)}` });
      }
    };
    proc.stdout.on('data', onLine);
    proc.stderr.on('data', onLine);
    if (task && task.signal) task.signal.addEventListener('abort', () => proc.kill());
    proc.on('error', reject);
    proc.on('exit', (code) => {
      if (code === 0 && fs.existsSync(paths.versionJson(versionId))) resolve();
      else {
        log.error('installer output:\n' + tail.join('\n'));
        reject(new Error(`${label} installer failed (exit ${code}): ${tail.slice(-3).join(' | ')}`));
      }
    });
  });
  fs.rmSync(jar, { force: true });
  log.info(`installed ${versionId}`);
  return versionId;
}

module.exports = { installFromInstaller };
