package ai.trapgaint.mobile.runtime;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;
import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

public class DeviceActionsTest {
    @Rule public TemporaryFolder temporary = new TemporaryFolder();

    @Test
    public void acceptsOnlyMatchingLocalProjectDownloadsUpToTheByteLimit() throws IOException {
        File files = temporary.getRoot().getCanonicalFile();
        Path folder = Files.createDirectories(files.toPath().resolve("Projects/notes"));
        Path source = Files.write(folder.resolve("予定 1.pdf"), new byte[]{1, 2});
        assertEquals(source.toFile(), DeviceActions.download(files, source.toString(), 2));
        assertThrows(IOException.class, () -> DeviceActions.download(files, source.toString(), null));
        assertThrows(IOException.class, () -> DeviceActions.download(files, source.toString(), 1));
        assertThrows(IOException.class, () -> DeviceActions.download(files, source.toString(), 3));
        assertThrows(IOException.class, () -> DeviceActions.download(files, folder.toString(), (int) folder.toFile().length()));
        assertThrows(IOException.class, () -> DeviceActions.download(files, folder.resolve("missing").toString(), 1));
        try (RandomAccessFile file = new RandomAccessFile(source.toFile(), "rw")) {
            file.setLength(0);
            assertThrows(IOException.class, () -> DeviceActions.download(files, source.toString(), 0));
            int max = 32 * 1024 * 1024;
            file.setLength(max);
            assertEquals(source.toFile(), DeviceActions.download(files, source.toString(), max));
            file.setLength(max + 1);
            assertThrows(IOException.class, () -> DeviceActions.download(files, source.toString(), max + 1));
        }
    }

    @Test
    public void rejectsHiddenFilesTraversalLinksAndAppData() throws IOException {
        File files = temporary.getRoot().getCanonicalFile();
        Path projects = Files.createDirectory(files.toPath().resolve("Projects"));
        for (String name : Arrays.asList(".config/profile", "Projects2/file", "Projects/.trapgaint/settings",
                "Projects/.env", "Projects/image\u202efdp.exe", "Projects/one\ntwo", "Projects/bad\\path")) {
            Path source = files.toPath().resolve(name);
            Files.createDirectories(source.getParent());
            Files.write(source, new byte[]{1});
            assertThrows(IOException.class, () -> DeviceActions.download(files, source.toString(), 1));
        }
        Path file = Files.write(projects.resolve("file"), new byte[]{1});
        Files.createSymbolicLink(projects.resolve("alias"), file);
        Files.createSymbolicLink(projects.resolve("outside"), files.toPath().resolve(".config"));
        for (String path : Arrays.asList("alias", "outside/profile", "../Projects2/file", "../Projects/file", "./file")) {
            assertThrows(IOException.class, () -> DeviceActions.download(files, projects.resolve(path).toString(), 1));
        }
        Files.move(projects, files.toPath().resolve("moved"));
        Files.createSymbolicLink(projects, files.toPath().resolve("moved"));
        assertThrows(IOException.class, () -> DeviceActions.download(files, file.toString(), 1));
    }

    @Test
    public void preservesBinaryDownloadsAndRejectsChangedLengths() throws IOException {
        byte[] bytes = new byte[128 * 1024 + 7];
        Arrays.fill(bytes, (byte) 0xf6);
        bytes[65536] = 0;
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        DeviceActions.copyDownload(new ByteArrayInputStream(bytes), out, bytes.length);
        assertArrayEquals(bytes, out.toByteArray());
        assertThrows(IOException.class, () -> DeviceActions.copyDownload(new ByteArrayInputStream(bytes), out, bytes.length + 1));
        assertThrows(IOException.class, () -> DeviceActions.copyDownload(new ByteArrayInputStream(bytes), out, bytes.length - 1));
    }

    @Test
    public void normalizesInvalidMimeTypesForThePicker() {
        assertEquals("application/pdf", DeviceActions.downloadMime("application/pdf"));
        assertEquals("image/svg+xml", DeviceActions.downloadMime("image/svg+xml"));
        assertEquals("application/octet-stream", DeviceActions.downloadMime(null));
        assertEquals("application/octet-stream", DeviceActions.downloadMime("*/*"));
        assertEquals("application/octet-stream", DeviceActions.downloadMime("image/png\ntext/plain"));
    }

    @Test
    public void acceptsOnlyValidClockTimesAndBoundedLabels() {
        assertTrue(DeviceActions.validAlarm(0, 0, null));
        assertTrue(DeviceActions.validAlarm(23, 59, "A".repeat(120)));
        assertFalse(DeviceActions.validAlarm(24, 0, null));
        assertFalse(DeviceActions.validAlarm(8, 60, null));
        assertFalse(DeviceActions.validAlarm(0, -1, null));
        assertFalse(DeviceActions.validAlarm(null, 15, null));
        assertFalse(DeviceActions.validAlarm(10, 30, "A".repeat(121)));
    }

    @Test
    public void rejectsEmptyAndOversizedDocuments() {
        assertTrue(DeviceActions.validPdf("文".repeat(120), "x".repeat(60000)));
        assertFalse(DeviceActions.validPdf("a".repeat(121), "ok"));
        assertFalse(DeviceActions.validPdf("a", "x".repeat(60001)));
        assertFalse(DeviceActions.validPdf("\n", "ok"));
        assertFalse(DeviceActions.validPdf("a", " \t\n"));
        assertFalse(DeviceActions.validPdf(null, null));
    }

    @Test
    public void preservesUnicodeButStripsPathComponentsAndExtraExtensions() {
        assertEquals("नोट्स 予定.pdf", DeviceActions.filename("../../नोट्स: 予定.PDF.pdf"));
        assertEquals("Document.pdf", DeviceActions.filename("?.pdf"));
        assertEquals("Meeting minutes.pdf", DeviceActions.filename("Meeting\r\nminutes"));
        String name = DeviceActions.filename("𠀀".repeat(80));
        assertEquals("𠀀".repeat(60) + ".pdf", name);
        assertTrue(name.getBytes(StandardCharsets.UTF_8).length < 255);
    }

    @Test
    public void placesEveryLineOnceWithoutSplittingTallOrExactlyFittingLines() {
        int[] tops = { 0, 25, 40, 51, 66, 80, 96 };
        assertEquals(Arrays.asList(2, 5, 6), DeviceActions.pageEnds(6, line -> tops[line], 40));
        assertEquals(Arrays.asList(2), DeviceActions.pageEnds(2, line -> tops[line], 40));
        assertThrows(IllegalArgumentException.class, () -> DeviceActions.pageEnds(1, line -> tops[line], 24));
    }

    @Test
    public void enforcesPageLimitWithoutTruncating() {
        assertEquals(100, DeviceActions.pageEnds(100, line -> line * 20, 20).size());
        assertThrows(IllegalArgumentException.class, () -> DeviceActions.pageEnds(101, line -> line * 20, 20));
    }
}
