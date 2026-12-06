package art.ramoi.letter;

import java.lang.reflect.Method;

public final class ExternalLinksCheck {
    private static final String SUPPORT = "https://lorddetson.github.io/?lang=ru";
    private static final String SOURCE = "https://github.com/LordDetson/secrets-of-great-art";
    private static final String[] OTHER_URLS = {
        null, "", "https://appassets.androidplatform.net/index.html",
        "http://lorddetson.github.io/?lang=ru", "https://lorddetson.github.io?lang=ru",
        "https://lorddetson.github.io:443/?lang=ru", "https://lorddetson.github.io/?lang=en",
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
        final Method policy;
        try {
            policy = Class.forName("art.ramoi.letter.ExternalLinks").getDeclaredMethod(
                "allows", String.class, String.class, boolean.class, boolean.class, boolean.class);
        } catch (ClassNotFoundException missing) {
            throw new AssertionError("The Android link policy must admit the two designated browser URLs.", missing);
        }
        int checks = 0;
        for (String url : new String[] {SUPPORT, SOURCE}) {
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
        System.out.println(checks + " external navigation policy checks passed.");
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
