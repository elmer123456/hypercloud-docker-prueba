import fs from 'node:fs';
import path from 'node:path';

const manifestPath = 'android/app/src/main/AndroidManifest.xml';
let manifest = fs.readFileSync(manifestPath, 'utf8');
if (!manifest.includes('<application')) throw new Error('Android manifest has no <application> element');
for (const permission of ['android.permission.CAMERA', 'android.permission.RECORD_AUDIO']) {
const declaration = `android:name="${permission}"`;
if (!manifest.includes(declaration)) manifest = manifest.replace('<application', ` <uses-permission ${declaration} />\n <application`);
}
for (const feature of ['android.software.leanback', 'android.hardware.touchscreen']) {
const declaration = `android:name="${feature}"`;
if (!manifest.includes(declaration)) manifest = manifest.replace('<application', ` <uses-feature ${declaration} android:required="false" />\n <application`);
}
manifest = manifest.replace(/<application\b([^>]*)>/, (tag, attributes) => attributes.includes('android:banner=') ? tag : `<application${attributes} android:banner="@drawable/hypercloud_tv_banner">`);
const launcher = /(<intent-filter>(?:(?!<\/intent-filter>)[\s\S])*?<action\s+android:name="android\.intent\.action\.MAIN"\s*\/>[\s\S]*?<category\s+android:name="android\.intent\.category\.LAUNCHER"\s*\/>)([\s\S]*?<\/intent-filter>)/;
if (!manifest.includes('android.intent.category.LEANBACK_LAUNCHER')) {
if (!launcher.test(manifest)) throw new Error('Android launcher intent filter not found for Leanback support');
manifest = manifest.replace(launcher, '$1\n <category android:name="android.intent.category.LEANBACK_LAUNCHER" />$2');
}
fs.writeFileSync(manifestPath, manifest);
const banner = 'android-icons/tv_banner.png';
if (fs.existsSync(banner)) {
const drawableDir = 'android/app/src/main/res/drawable-nodpi';
fs.mkdirSync(drawableDir, { recursive: true });
fs.copyFileSync(banner, path.join(drawableDir, 'hypercloud_tv_banner.png'));
}
