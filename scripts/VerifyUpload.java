import java.io.*;
import java.nio.file.*;
import java.security.*;
import java.security.cert.X509Certificate;
import java.util.*;
import java.util.jar.*;
import javax.naming.ldap.LdapName;

// JDK 17 source-file launcher. Never pass a password as a process argument.
class VerifyUpload {
    private static String expected;

    static void stop(String reason) {
        System.err.println("Upload verification failed: " + reason);
        System.exit(1);
    }

    static void certificate(X509Certificate cert) throws Exception {
        cert.checkValidity();
        for (var rdn : new LdapName(cert.getSubjectX500Principal().getName()).getRdns()) {
            if ("CN".equalsIgnoreCase(rdn.getType()) &&
                "Android Debug".equalsIgnoreCase(rdn.getValue().toString())) stop("debug certificate");
        }
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(cert.getEncoded());
        if (!expected.equalsIgnoreCase(HexFormat.of().formatHex(digest))) stop("unexpected upload certificate");
    }

    static void preflight(Path android) throws Exception {
        var file = android.resolve("key.properties");
        if (!Files.isRegularFile(file)) stop("missing android/key.properties");
        var props = new Properties();
        try (var stream = Files.newInputStream(file)) { props.load(stream); }
        for (var field : List.of("storeFile", "keyAlias", "storePassword", "keyPassword")) {
            if (props.getProperty(field, "").isBlank()) stop("missing " + field);
        }
        var alias = props.getProperty("keyAlias");
        var store = android.resolve("app").resolve(props.getProperty("storeFile"));
        if (!Files.isRegularFile(store)) stop("missing keystore");
        if ("androiddebugkey".equalsIgnoreCase(alias) ||
            "debug.keystore".equalsIgnoreCase(store.toRealPath().getFileName().toString())) stop("debug signing");
        var password = props.getProperty("storePassword").toCharArray();
        var keyPassword = props.getProperty("keyPassword").toCharArray();
        try {
            var keys = KeyStore.getInstance(store.toFile(), password);
            if (!keys.isKeyEntry(alias)) stop("missing private key alias");
            certificate((X509Certificate) keys.getCertificate(alias));
            if (!(keys.getKey(alias, keyPassword) instanceof PrivateKey)) stop("missing private key");
        } finally {
            Arrays.fill(password, '\0');
            Arrays.fill(keyPassword, '\0');
            props.clear();
        }
    }

    static void bundle(Path path) throws Exception {
        // JarFile verifies digests only when each entry is read to EOF.
        try (var jar = new JarFile(path.toFile(), true)) {
            var names = new HashSet<String>();
            var entries = jar.entries();
            while (entries.hasMoreElements()) {
                var entry = entries.nextElement();
                var name = entry.getName();
                if (!names.add(name)) stop("duplicate bundle entry");
                if (entry.isDirectory()) continue;
                try (var in = jar.getInputStream(entry)) { in.transferTo(OutputStream.nullOutputStream()); }
                if (name.matches("(?i)META-INF/(MANIFEST\\.MF|[^/]+\\.(SF|RSA|DSA|EC))")) continue;
                var signers = entry.getCodeSigners();
                if (signers == null || signers.length != 1) stop("unsigned or multiply signed bundle entry");
                certificate((X509Certificate) signers[0].getSignerCertPath().getCertificates().get(0));
            }
            if (!names.contains("BundleConfig.pb") || !names.contains("base/manifest/AndroidManifest.xml"))
                stop("missing bundle structure");
        }
    }

    public static void main(String[] args) {
        try {
            expected = System.getenv("QUOTA_UPLOAD_SHA256");
            if (expected == null || !expected.matches("(?i)([a-f0-9]{64}|([a-f0-9]{2}:){31}[a-f0-9]{2})"))
                stop("configure QUOTA_UPLOAD_SHA256 from Play Console");
            expected = expected.replace(":", "");
            if ("preflight".equals(args[0])) preflight(Path.of(args[1]));
            else if ("bundle".equals(args[0])) bundle(Path.of(args[1]));
            else stop("unknown verification mode");
        } catch (Exception failure) {
            stop("check keystore credentials, certificate validity or bundle signature");
        }
    }
}
