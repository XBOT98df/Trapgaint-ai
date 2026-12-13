package ai.trapgaint.mobile.runtime;

import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import org.junit.Test;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

public class DeviceActionsTest {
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
