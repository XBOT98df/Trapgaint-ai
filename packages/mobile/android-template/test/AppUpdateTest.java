package ai.trapgaint.mobile.runtime;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import org.junit.Test;
import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

public class AppUpdateTest {
    private static final String HASH = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
    private static final AppUpdate UPDATE = new AppUpdate("1.10.2", HASH, 3);

    @Test
    public void onlyStableNewerVersionsCanInstall() {
        assertTrue(UPDATE.newerThan("1.9.10"));
        assertTrue(UPDATE.newerThan("1.10.1"));
        assertFalse(UPDATE.newerThan("1.10.2"));
        assertFalse(UPDATE.newerThan("2.0.0"));
        assertFalse(UPDATE.newerThan(null));
        for (String invalid : Arrays.asList("1.0", "1.0.0-beta", "1.00.0", "1.2.3/other.apk", "../../2.0.0")) {
            assertThrows(IllegalArgumentException.class, () -> new AppUpdate(invalid, HASH, 3));
        }
    }

    @Test
    public void rejectsUnboundedOrInvalidAssets() {
        assertThrows(IllegalArgumentException.class, () -> new AppUpdate("1.2.3", HASH, 0));
        assertThrows(IllegalArgumentException.class, () -> new AppUpdate("1.2.3", HASH, 512 * 1024 * 1024 + 1));
        assertThrows(IllegalArgumentException.class, () -> new AppUpdate("1.2.3", HASH.substring(1), 3));
        assertThrows(IllegalArgumentException.class, () -> new AppUpdate("1.2.3", "../" + HASH, 3));
    }

    @Test
    public void verifiesExactByteCountAndDigest() throws Exception {
        byte[] valid = {'a', 'b', 'c'};
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        UPDATE.verify(new ByteArrayInputStream(valid), out, null);
        assertArrayEquals(valid, out.toByteArray());
        for (byte[] invalid : new byte[][]{{'a', 'b'}, {'a', 'b', 'c', 'd'}, {'a', 'b', 'd'}}) {
            assertThrows(SecurityException.class, () -> UPDATE.verify(new ByteArrayInputStream(invalid), null, null));
        }
    }

    @Test
    public void onlyReportsCompletionAfterVerification() {
        byte[] bytes = new byte[65536 * 4];
        AppUpdate update = new AppUpdate("1.2.3", HASH, bytes.length);
        ArrayList<Integer> reported = new ArrayList<>();
        assertThrows(SecurityException.class, () -> update.verify(new ByteArrayInputStream(bytes), null, reported::add));
        assertEquals(Arrays.asList(25, 50, 75), reported);
    }

    @Test
    public void redirectsStayOnGitHubReleaseStorage() throws Exception {
        String host = "release-assets.githubusercontent.com";
        assertEquals(host, AppUpdate.assetRedirect("https://" + host + "/download?token=abc").getHost());
        for (String invalid : Arrays.asList("http://" + host, "https://" + host + ".example.com/",
                "https://user@" + host, "https://" + host + ":8888/", "file:///tmp/app.apk", null)) {
            assertThrows(IOException.class, () -> AppUpdate.assetRedirect(invalid));
        }
    }
}
