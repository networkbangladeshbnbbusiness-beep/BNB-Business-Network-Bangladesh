import fs from 'fs';
import path from 'path';

const ROOT = process.cwd();
const ADMIN_APP_ID = 'com.bnb.business.admin';
const ADMIN_APP_NAME = 'BNB এডমিন প্যানেল';

function updateCapacitorConfig() {
  const capConfigPath = path.join(ROOT, 'capacitor.config.json');
  const raw = fs.readFileSync(capConfigPath, 'utf8');
  const cfg = JSON.parse(raw);
  cfg.appId = ADMIN_APP_ID;
  cfg.appName = ADMIN_APP_NAME;
  fs.writeFileSync(capConfigPath, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
  console.log(`[AdminAPK] Updated capacitor.config.json -> ${ADMIN_APP_ID}`);
}

function updateBuildGradle() {
  const gradlePath = path.join(ROOT, 'android/app/build.gradle');
  let gradle = fs.readFileSync(gradlePath, 'utf8');
  gradle = gradle
    .replace(/namespace\s*=\s*["'][^"']+["']/, `namespace = "${ADMIN_APP_ID}"`)
    .replace(/applicationId\s+["'][^"']+["']/, `applicationId "${ADMIN_APP_ID}"`);
  fs.writeFileSync(gradlePath, gradle, 'utf8');
  console.log(`[AdminAPK] Updated android/app/build.gradle -> ${ADMIN_APP_ID}`);
}

function updateStringsXml() {
  const stringsPath = path.join(ROOT, 'android/app/src/main/res/values/strings.xml');
  const existing = fs.existsSync(stringsPath) ? fs.readFileSync(stringsPath, 'utf8') : '';
  const admobMatch = existing.match(/<string\s+name="admob_app_id"[^>]*>([^<]+)<\/string>/);
  const admobAppId = admobMatch ? admobMatch[1].trim() : 'ca-app-pub-3915991252409555~8837060762';

  const content = `<?xml version='1.0' encoding='utf-8'?>
<resources>
    <string name="app_name">${ADMIN_APP_NAME}</string>
    <string name="title_activity_main">${ADMIN_APP_NAME}</string>
    <string name="package_name">${ADMIN_APP_ID}</string>
    <string name="custom_url_scheme">${ADMIN_APP_ID}</string>
    <string name="admob_app_id">${admobAppId}</string>
</resources>
`;
  fs.writeFileSync(stringsPath, content, 'utf8');
  console.log(`[AdminAPK] Updated strings.xml -> ${ADMIN_APP_NAME} (${ADMIN_APP_ID}) with admob_app_id`);
}

function updateAndroidManifest() {
  const manifestPath = path.join(ROOT, 'android/app/src/main/AndroidManifest.xml');
  let manifest = fs.readFileSync(manifestPath, 'utf8');

  manifest = manifest.replace(/android:scheme="bnbnetwork"/g, 'android:scheme="bnbadmin"');

  const adminAppLinksBlock = `            <!-- Android App Links strictly scoped to /admin for Standalone Admin APK -->
            <intent-filter android:autoVerify="true">
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="https" android:host="businessnetworkbangladesh.com" android:pathPrefix="/admin" />
                <data android:scheme="https" android:host="www.businessnetworkbangladesh.com" android:pathPrefix="/admin" />
            </intent-filter>`;

  manifest = manifest.replace(
    /\s*<!-- Android App Links for production domain and wallet redirects -->[\s\S]*?<\/intent-filter>/,
    `\n${adminAppLinksBlock}`
  );

  fs.writeFileSync(manifestPath, manifest, 'utf8');
  console.log('[AdminAPK] Updated AndroidManifest.xml with bnbadmin scheme & /admin App Links');
}

function migrateJavaSources() {
  const srcJavaRoot = path.join(ROOT, 'android/app/src/main/java');
  const oldPkgDir = path.join(srcJavaRoot, 'com/bnb/business/network');
  const newPkgDir = path.join(srcJavaRoot, 'com/bnb/business/admin');

  if (!fs.existsSync(oldPkgDir)) {
    if (fs.existsSync(path.join(newPkgDir, 'MainActivity.java'))) {
      console.log(`[AdminAPK] Java sources already migrated to ${ADMIN_APP_ID}`);
      return;
    }
    throw new Error(`Expected Java source directory not found at ${oldPkgDir}`);
  }

  fs.mkdirSync(newPkgDir, { recursive: true });

  const migratedFiles = [];
  const walkAndMigrate = (currentDir, relPrefix = '') => {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const srcPath = path.join(currentDir, entry.name);
      const relPath = relPrefix ? path.join(relPrefix, entry.name) : entry.name;
      const destPath = path.join(newPkgDir, relPath);

      if (entry.isDirectory()) {
        fs.mkdirSync(destPath, { recursive: true });
        walkAndMigrate(srcPath, relPath);
      } else if (entry.isFile()) {
        if (entry.name.endsWith('.java') || entry.name.endsWith('.kt')) {
          let code = fs.readFileSync(srcPath, 'utf8');
          code = code
            .replace(/^package\s+com\.bnb\.business\.network(\.[a-zA-Z0-9_.]+)?\s*;/m, `package ${ADMIN_APP_ID}$1;`)
            .replace(/com\.bnb\.business\.network\./g, `${ADMIN_APP_ID}.`)
            .replace(/bnb_native_prefs/g, 'bnb_admin_native_prefs')
            .replace(/bnb_native_bio_prefs/g, 'bnb_admin_native_bio_prefs')
            .replace(/bnb_admob_prefs/g, 'bnb_admin_admob_prefs');
          fs.writeFileSync(destPath, code, 'utf8');
        } else {
          fs.copyFileSync(srcPath, destPath);
        }
        migratedFiles.push(relPath);
      }
    }
  };

  walkAndMigrate(oldPkgDir);

  if (!fs.existsSync(path.join(newPkgDir, 'MainActivity.java'))) {
    throw new Error(`MainActivity.java was not migrated to ${newPkgDir}`);
  }

  fs.rmSync(oldPkgDir, { recursive: true, force: true });
  console.log(`[AdminAPK] Migrated ${migratedFiles.length} source file(s) to ${ADMIN_APP_ID}: ${migratedFiles.join(', ')}`);
}

function updateGoogleServicesIfPresent() {
  const gsPath = path.join(ROOT, 'android/app/google-services.json');
  if (!fs.existsSync(gsPath)) return;
  try {
    const raw = fs.readFileSync(gsPath, 'utf8');
    const json = JSON.parse(raw);
    if (Array.isArray(json.client)) {
      json.client = json.client.map((client) => {
        if (client?.client_info?.android_client_info?.package_name === 'com.bnb.business.network') {
          client.client_info.android_client_info.package_name = ADMIN_APP_ID;
        }
        return client;
      });
    }
    fs.writeFileSync(gsPath, JSON.stringify(json, null, 2) + '\n', 'utf8');
    console.log(`[AdminAPK] Updated google-services.json -> ${ADMIN_APP_ID}`);
  } catch (err) {
    console.warn('[AdminAPK] Warning updating google-services.json:', err);
  }
}

updateCapacitorConfig();
updateBuildGradle();
updateStringsXml();
updateAndroidManifest();
migrateJavaSources();
updateGoogleServicesIfPresent();
