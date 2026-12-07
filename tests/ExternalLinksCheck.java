package art.ramoi.letter;

import java.lang.reflect.Method;
import java.net.URI;
import java.net.URLDecoder;

public final class ExternalLinksCheck {
    private static final String SUPPORT = "https://lorddetson.github.io/?lang=ru";
    private static final String ENGLISH_SUPPORT = "https://lorddetson.github.io/?lang=en";
    private static final String SOURCE = "https://github.com/LordDetson/secrets-of-great-art";
    private static final String ADDRESS = "babanin.dima@gmail.com";
    private static final String ROUTE = "mailto:" + ADDRESS + "?game-action=";
    private static final String[] OTHER_URLS = {
        null, "", "https://appassets.androidplatform.net/index.html",
        "http://lorddetson.github.io/?lang=ru", "https://lorddetson.github.io?lang=ru",
        "https://lorddetson.github.io:443/?lang=ru", "https://lorddetson.github.io/?lang=de",
        "https://lorddetson.github.io/?lang=ru&other=1", "https://lorddetson.github.io/?lang=%72u",
        "https://lorddetson.github.io/?lang=ru#top", "https://lorddetson.github.io.evil.test/?lang=ru",
        "https://lorddetson.github.io@evil.test/?lang=ru",
        "https://github.com/lorddetson/secrets-of-great-art",
        "https://github.com/LordDetson/secrets-of-great-art/",
        "https://github.com/LordDetson/secrets-of-great-art?tab=readme",
        "https://github.com/LordDetson/secrets-of-great-art#readme",
        "https://github.com/LordDetson/secrets-of-great-art/issues", "intent://github.com/"
    };

    public static void main(String[] args) throws Exception {
        if (args.length > 0 && args[0].equals("drafts")) {
            System.out.println(checkDrafts() + " mail draft checks passed.");
            return;
        }
        final Method policy;
        try {
            policy = Class.forName("art.ramoi.letter.ExternalLinks").getDeclaredMethod(
                "allows", String.class, String.class, boolean.class, boolean.class, boolean.class);
        } catch (ClassNotFoundException missing) {
            throw new AssertionError("The Android link policy must admit the two designated browser URLs.", missing);
        }
        int checks = 0;
        for (String url : new String[] {SUPPORT, ENGLISH_SUPPORT, SOURCE}) {
            check(policy, true, url, "GET", true, true, false);
            check(policy, false, url, "POST", true, true, false);
            check(policy, false, url, "get", true, true, false);
            check(policy, false, url, "GET", false, true, false);
            check(policy, false, url, "GET", true, false, false);
            check(policy, false, url, "GET", true, true, true);
            checks += 6;
        }
        for (String url : OTHER_URLS) {
            check(policy, false, url, "GET", true, true, false);
            checks++;
        }
        checks += checkDrafts();
        System.out.println(checks + " external navigation policy checks passed.");
    }

    private static int checkDrafts() throws Exception {
        final String version = "2.0.5";
        int checks = 0;
        for (String language : new String[] {"en", "ru"}) {
            for (String action : new String[] {"feedback", "bug"}) {
                final String route = ROUTE + action + "&lang=" + language;
                final String base = mailDraft(route, "GET", true, true, false, version);
                final String draft = new URI(base).getRawSchemeSpecificPart();
                if (!draft.matches(ADDRESS.replace(".", "\\.") + "\\?subject=[^&]+&body=[^&]+")) {
                    throw new AssertionError("Unexpected mailto fields: " + base);
                }
                checkDraftLineBreaks(draft, language, action);
                final String content = URLDecoder.decode(draft, "UTF-8");
                final boolean russian = language.equals("ru");
                final boolean bug = action.equals("bug");
                if (!content.contains(russian ? "Секреты великого искусства" : "Secrets of Great Art")
                    || !content.contains(russian ? (bug ? "ошибк" : "отзыв") : (bug ? "Bug report" : "Feedback"))
                    || content.contains((russian ? "Версия игры: " : "Game version: ") + version + "\r\n") != bug
                    || content.contains(russian ? "Сцена " : "Scene ")) {
                    throw new AssertionError("Unexpected draft content: " + content);
                }
                rejectDraft(route, "POST", true, true, false);
                rejectDraft(route, "get", true, true, false);
                rejectDraft(route, "GET", false, true, false);
                rejectDraft(route, "GET", true, false, false);
                rejectDraft(route, "GET", true, true, true);
                checks += 7;
                if (bug) {
                    for (String scene : new String[] {"1", "100"}) {
                        final String localized = URLDecoder.decode(mailDraft(
                            route + "&scene=" + scene, "GET", true, true, false, version), "UTF-8");
                        if (!localized.contains((russian ? "Сцена " : "Scene ") + scene + "\r\n")) {
                            throw new AssertionError("Missing scene context: " + localized);
                        }
                        checks++;
                    }
                }
            }
        }
        for (String route : new String[] {null, "", "mailto:" + ADDRESS, "MAILTO:" + ADDRESS + "?game-action=bug&lang=en",
            "mailto:other@example.com?game-action=bug&lang=en", "mailto:" + ADDRESS + ",other@example.com?game-action=bug&lang=en",
            ROUTE + "bug&lang=%65n", ROUTE + "bug&lang=de", ROUTE + "bug&lang=en&scene=0",
            ROUTE + "bug&lang=en&scene=01", ROUTE + "bug&lang=en&scene=101", ROUTE + "bug&lang=en&scene=1.5",
            ROUTE + "bug&lang=en&scene=1&scene=2", ROUTE + "feedback&lang=en&scene=1",
            ROUTE + "bug&lang=en&subject=spoofed", ROUTE + "bug&lang=en&bcc=other@example.com",
            ROUTE + "bug&lang=en%0D%0ABcc:other@example.com", ROUTE + "bug&lang=en#fragment",
            ROUTE + "bug&lang=en\n", SUPPORT, ENGLISH_SUPPORT, SOURCE}) {
            rejectDraft(route, "GET", true, true, false);
            checks++;
        }
        return checks;
    }

    private static void checkDraftLineBreaks(String draft, String language, String action) {
        final int bodyStart = draft.indexOf("&body=");
        final String header = draft.substring(0, bodyStart);
        final String body = draft.substring(bodyStart + "&body=".length());
        final String bodyWithoutCrLf = body.replace("%0D%0A", "");
        if (header.contains("%0D") || header.contains("%0A") || body.equals(bodyWithoutCrLf)
            || bodyWithoutCrLf.contains("%0D") || bodyWithoutCrLf.contains("%0A")) {
            throw new AssertionError("Expected encoded CRLF only in the " + language + " " + action + " body: " + draft);
        }
    }

    private static String mailDraft(String url, String method, boolean mainFrame, boolean gesture, boolean redirect,
                                    String version) throws Exception {
        return (String) ExternalLinks.class.getDeclaredMethod("mailDraft", String.class, String.class, boolean.class,
            boolean.class, boolean.class, String.class).invoke(null, url, method, mainFrame, gesture, redirect, version);
    }

    private static void rejectDraft(String url, String method, boolean mainFrame, boolean gesture, boolean redirect)
            throws Exception {
        if (mailDraft(url, method, mainFrame, gesture, redirect, "2.0.5") != null) {
            throw new AssertionError("Unexpected mailto admission: " + url);
        }
    }

    private static void check(Method policy, boolean expected, String url, String method, boolean mainFrame,
                              boolean gesture, boolean redirect) throws Exception {
        final boolean actual = (boolean) policy.invoke(null, url, method, mainFrame, gesture, redirect);
        if (actual != expected) {
            throw new AssertionError(method + " " + url + ", main frame=" + mainFrame
                + ", gesture=" + gesture + ", redirect=" + redirect + ": expected " + expected);
        }
    }
}
