package ai.trapgaint.mobile.runtime;

import java.util.ArrayList;
import java.util.List;
import java.util.function.IntUnaryOperator;

/** Input limits and page boundaries shared by the Android renderer and its JVM tests. */
final class DeviceActions {
    static boolean validAlarm(Integer hour, Integer minute, String label) {
        return hour != null && hour >= 0 && hour < 24 && minute != null && minute >= 0 && minute < 60
            && (label == null || label.length() <= 120);
    }

    static boolean validPdf(String title, String content) {
        return title != null && title.length() <= 120 && !title.trim().isEmpty()
            && content != null && content.length() <= 60000 && !content.trim().isEmpty();
    }

    static String filename(String title) {
        String name = title.trim().replaceFirst("(?i)(\\.pdf)+$", "")
            .replaceAll("[^\\p{L}\\p{M}\\p{N}_()-]+", " ").trim();
        // Leave room for the extension even with four-byte UTF-8 characters.
        if (name.codePointCount(0, name.length()) > 60) name = name.substring(0, name.offsetByCodePoints(0, 60)).trim();
        return (name.isEmpty() ? "Document" : name) + ".pdf";
    }

    /** Each end is exclusive. Use measured line heights so fallback fonts and the title fit. */
    static List<Integer> pageEnds(int lines, IntUnaryOperator top, int height) {
        ArrayList<Integer> ends = new ArrayList<>();
        int first = 0;
        while (first < lines) {
            if (ends.size() == 100) throw new IllegalArgumentException("PDF_TOO_LONG");
            int end = first;
            int bottom = top.applyAsInt(first) + height;
            while (end < lines && top.applyAsInt(end + 1) <= bottom) end++;
            if (end == first) throw new IllegalArgumentException("PDF_TOO_LONG");
            ends.add(end);
            first = end;
        }
        return ends;
    }
}
