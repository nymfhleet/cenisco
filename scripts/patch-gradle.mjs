import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const cap = JSON.parse(fs.readFileSync(path.join(root, 'capacitor.config.json'), 'utf8'));
const appId = cap.appId || 'app.cenisco.mobile';
const pkgPath = appId.split('.').join('/');

const androidDir = path.join(root, 'android');
const appDir = path.join(androidDir, 'app');
if (!fs.existsSync(appDir)) {
  console.error('android/app directory not found. Run `npx cap add android` first.');
  process.exit(1);
}

const javaDir = path.join(appDir, 'src/main/java', pkgPath);
const resDir = path.join(appDir, 'src/main/res');
fs.mkdirSync(javaDir, { recursive: true });

// 1. Patch android/app/build.gradle (versionName, versionCode, release signing, splashscreen dep)
const gradlePath = path.join(appDir, 'build.gradle');
let gradle = fs.readFileSync(gradlePath, 'utf8');

gradle = gradle
  .replace(/versionCode\s+\d+/, `versionCode ${pkg.versionCode}`)
  .replace(/versionName\s+"[^"]*"/, `versionName "${pkg.version}"`);

if (!gradle.includes('androidx.core:core-splashscreen')) {
  gradle = gradle.replace(
    /dependencies\s*\{/,
    `dependencies {\n    implementation "androidx.core:core-splashscreen:1.0.1"`
  );
}

const signingBlock = `    signingConfigs {
        release {
            def ksPropsFile = rootProject.file("keystore.properties")
            if (ksPropsFile.exists()) {
                def ksProps = new Properties()
                ksPropsFile.withInputStream { ksProps.load(it) }
                storeFile rootProject.file(ksProps['storeFile'])
                storePassword ksProps['storePassword']
                keyAlias ksProps['keyAlias']
                keyPassword ksProps['keyPassword']
            }
        }
    }`;

if (!gradle.includes('signingConfigs {')) {
  gradle = gradle.replace(/buildTypes\s*\{/, `${signingBlock}\n    buildTypes {`);
}

if (!gradle.includes('signingConfig signingConfigs.release')) {
  gradle = gradle.replace(
    /(buildTypes\s*\{[\s\S]*?release\s*\{)/,
    `$1\n            if (rootProject.file("keystore.properties").exists()) {\n                signingConfig signingConfigs.release\n            }`
  );
}
fs.writeFileSync(gradlePath, gradle, 'utf8');

// 2. Unstretched Splash Screens (Android 8 -> Android 16+)
const splashMarkSrc = path.join(root, 'assets/cenisco_splash_mark.png');
const drawableNodpi = path.join(resDir, 'drawable-nodpi');
const drawableDir = path.join(resDir, 'drawable');
const valuesDir = path.join(resDir, 'values');
const valuesV31Dir = path.join(resDir, 'values-v31');
[drawableNodpi, drawableDir, valuesDir, valuesV31Dir].forEach(d => fs.mkdirSync(d, { recursive: true }));

if (fs.existsSync(splashMarkSrc)) {
  fs.copyFileSync(splashMarkSrc, path.join(drawableNodpi, 'cenisco_splash_mark.png'));
}

fs.writeFileSync(path.join(drawableDir, 'cenisco_splash_inset.xml'), `<?xml version="1.0" encoding="utf-8"?>
<layer-list xmlns:android="http://schemas.android.com/apk/res/android">
    <item android:drawable="@color/cenisco_bg" />
    <item
        android:width="144dp"
        android:height="144dp"
        android:gravity="center"
        android:drawable="@drawable/cenisco_splash_mark" />
</layer-list>
`, 'utf8');

fs.writeFileSync(path.join(valuesDir, 'cenisco_colors.xml'), `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="cenisco_bg">#090909</color>
</resources>
`, 'utf8');

fs.writeFileSync(path.join(valuesV31Dir, 'styles.xml'), `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="AppTheme.NoActionBarLaunch" parent="Theme.SplashScreen">
        <item name="windowSplashScreenBackground">@color/cenisco_bg</item>
        <item name="windowSplashScreenAnimatedIcon">@drawable/cenisco_splash_inset</item>
        <item name="postSplashScreenTheme">@style/AppTheme.NoActionBar</item>
    </style>
</resources>
`, 'utf8');

// 3. FileProvider paths (res/xml/file_paths.xml)
const xmlDir = path.join(resDir, 'xml');
fs.mkdirSync(xmlDir, { recursive: true });
fs.writeFileSync(path.join(xmlDir, 'file_paths.xml'), `<?xml version="1.0" encoding="utf-8"?>
<paths xmlns:android="http://schemas.android.com/apk/res/android">
    <cache-path name="updates" path="updates/" />
    <external-files-path name="external_files" path="." />
    <external-path name="external_storage" path="." />
</paths>
`, 'utf8');

// 4. Generate CeniscoInstallReceiver.java
fs.writeFileSync(path.join(javaDir, 'CeniscoInstallReceiver.java'), `package ${appId};

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;

public class CeniscoInstallReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT);
            if (confirm != null) {
                confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(confirm);
            }
        }
    }
}
`, 'utf8');

// 5. Generate CeniscoUpdaterPlugin.java (GitHub Releases OTA + PackageInstaller Session + FileProvider fallback + stale APK purge)
fs.writeFileSync(path.join(javaDir, 'CeniscoUpdaterPlugin.java'), `package ${appId};

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

@CapacitorPlugin(name = "CeniscoUpdater")
public class CeniscoUpdaterPlugin extends Plugin {
    private File pendingApkFile = null;

    @Override
    public void load() {
        purgeStaleUpdates();
    }

    private void purgeStaleUpdates() {
        File dir = new File(getContext().getCacheDir(), "updates");
        if (dir.exists() && dir.isDirectory()) {
            File[] files = dir.listFiles();
            if (files != null) {
                for (File f : files) {
                    if (f.isFile() && f.getName().endsWith(".apk")) {
                        f.delete();
                    }
                }
            }
        }
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        if (pendingApkFile != null && pendingApkFile.exists()) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || getContext().getPackageManager().canRequestPackageInstalls()) {
                File apk = pendingApkFile;
                pendingApkFile = null;
                installApk(apk);
            }
        }
    }

    @PluginMethod
    public void checkForUpdate(PluginCall call) {
        final String repo = call.getString("repo", "");
        final String token = call.getString("token", "");
        if (repo == null || !repo.contains("/")) {
            call.reject("Repository must be in owner/repo format.");
            return;
        }
        new Thread(() -> {
            try {
                URL url = new URL("https://api.github.com/repos/" + repo + "/releases/latest");
                HttpURLConnection conn = (HttpURLConnection) url.openConnection();
                conn.setRequestProperty("Accept", "application/vnd.github+json");
                conn.setRequestProperty("User-Agent", "Cenisco-Android-Updater");
                if (token != null && !token.isEmpty()) {
                    conn.setRequestProperty("Authorization", "Bearer " + token);
                }
                int code = conn.getResponseCode();
                if (code != 200) {
                    call.reject("GitHub API returned HTTP " + code);
                    return;
                }
                BufferedReader reader = new BufferedReader(new InputStreamReader(conn.getInputStream()));
                StringBuilder sb = new StringBuilder();
                String line;
                while ((line = reader.readLine()) != null) sb.append(line);
                reader.close();

                JSONObject rel = new JSONObject(sb.toString());
                String tag = rel.optString("tag_name", "").replaceFirst("^v", "");
                String notes = rel.optString("body", "");
                String apkUrl = "";
                JSONArray assets = rel.optJSONArray("assets");
                if (assets != null) {
                    for (int i = 0; i < assets.length(); i++) {
                        JSONObject a = assets.getJSONObject(i);
                        if (a.optString("name", "").endsWith(".apk")) {
                            apkUrl = a.optString("browser_download_url", "");
                            break;
                        }
                    }
                }
                JSObject ret = new JSObject();
                ret.put("version", tag);
                ret.put("notes", notes);
                ret.put("apkUrl", apkUrl);
                call.resolve(ret);
            } catch (Exception ex) {
                call.reject("Update check failed: " + ex.getMessage());
            }
        }).start();
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        final String apkUrl = call.getString("apkUrl", "");
        final String fileName = call.getString("fileName", "cenisco-update.apk");
        final String token = call.getString("token", "");
        if (apkUrl == null || apkUrl.isEmpty()) {
            call.reject("Missing apkUrl");
            return;
        }
        new Thread(() -> {
            try {
                File dir = new File(getContext().getCacheDir(), "updates");
                if (!dir.exists()) dir.mkdirs();
                File apkFile = new File(dir, fileName);

                URL url = new URL(apkUrl);
                HttpURLConnection conn = (HttpURLConnection) url.openConnection();
                conn.setInstanceFollowRedirects(true);
                conn.setRequestProperty("User-Agent", "Cenisco-Android-Updater");
                if (token != null && !token.isEmpty()) {
                    conn.setRequestProperty("Authorization", "Bearer " + token);
                }
                long total = conn.getContentLengthLong();
                InputStream in = conn.getInputStream();
                FileOutputStream out = new FileOutputStream(apkFile);
                byte[] buf = new byte[8192];
                long readBytes = 0;
                int n;
                int lastPct = -1;
                while ((n = in.read(buf)) > 0) {
                    out.write(buf, 0, n);
                    readBytes += n;
                    if (total > 0) {
                        int pct = (int) ((readBytes * 100L) / total);
                        if (pct != lastPct) {
                            lastPct = pct;
                            JSObject ev = new JSObject();
                            ev.put("progress", pct);
                            notifyListeners("downloadProgress", ev);
                        }
                    }
                }
                out.flush();
                out.close();
                in.close();

                // Mirror copy to Downloads/Cenisco/ when writable
                try {
                    File dlDir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "Cenisco");
                    if (!dlDir.exists()) dlDir.mkdirs();
                    File mirror = new File(dlDir, fileName);
                    try (FileInputStream fis = new FileInputStream(apkFile); FileOutputStream fos = new FileOutputStream(mirror)) {
                        byte[] mBuf = new byte[8192];
                        int mRead;
                        while ((mRead = fis.read(mBuf)) > 0) fos.write(mBuf, 0, mRead);
                    }
                } catch (Exception ignored) {}

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getContext().getPackageManager().canRequestPackageInstalls()) {
                    pendingApkFile = apkFile;
                    Intent permIntent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()));
                    permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    getContext().startActivity(permIntent);
                    JSObject ret = new JSObject();
                    ret.put("status", "permission_required");
                    call.resolve(ret);
                    return;
                }

                installApk(apkFile);
                JSObject ret = new JSObject();
                ret.put("status", "installing");
                call.resolve(ret);
            } catch (Exception ex) {
                call.reject("Download failed: " + ex.getMessage());
            }
        }).start();
    }

    private void installApk(File apkFile) {
        Context ctx = getContext();
        try {
            PackageInstaller installer = ctx.getPackageManager().getPackageInstaller();
            PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
            int sessionId = installer.createSession(params);
            PackageInstaller.Session session = installer.openSession(sessionId);
            try (InputStream in = new FileInputStream(apkFile); OutputStream out = session.openWrite("cenisco_pkg", 0, apkFile.length())) {
                byte[] buf = new byte[16384];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                session.fsync(out);
            }
            Intent intent = new Intent(ctx, CeniscoInstallReceiver.class);
            int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                ? PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE
                : PendingIntent.FLAG_UPDATE_CURRENT;
            PendingIntent pi = PendingIntent.getBroadcast(ctx, sessionId, intent, flags);
            session.commit(pi.getIntentSender());
            session.close();
        } catch (Exception fallbackEx) {
            Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", apkFile);
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(uri, "application/vnd.android.package-archive");
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(i);
        }
    }
}
`, 'utf8');

// 6. Patch MainActivity.java (Edge-to-Edge + Register CeniscoUpdaterPlugin)
const mainActPath = path.join(javaDir, 'MainActivity.java');
fs.writeFileSync(mainActPath, `package ${appId};

import android.os.Bundle;
import androidx.core.view.WindowCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(CeniscoUpdaterPlugin.class);
        super.onCreate(savedInstanceState);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
    }
}
`, 'utf8');

// 7. Patch AndroidManifest.xml (REQUEST_INSTALL_PACKAGES + CeniscoInstallReceiver)
const manifestPath = path.join(appDir, 'src/main/AndroidManifest.xml');
let manifest = fs.readFileSync(manifestPath, 'utf8');
if (!manifest.includes('REQUEST_INSTALL_PACKAGES')) {
  manifest = manifest.replace(
    '</manifest>',
    '    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />\n</manifest>'
  );
}
if (!manifest.includes('CeniscoInstallReceiver')) {
  manifest = manifest.replace(
    '</application>',
    '        <receiver android:name=".CeniscoInstallReceiver" android:exported="false" />\n    </application>'
  );
}
fs.writeFileSync(manifestPath, manifest, 'utf8');

console.log(`Patched Android project cleanly: ${appId} v${pkg.version} (${pkg.versionCode})`);
