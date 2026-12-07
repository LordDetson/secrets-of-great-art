package art.ramoi.letter;

import java.io.UnsupportedEncodingException;
import java.net.URLEncoder;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class ExternalLinks {
    private static final String SUPPORT_RU = "https://lorddetson.github.io/?lang=ru";
    private static final String SUPPORT_EN = "https://lorddetson.github.io/?lang=en";
    private static final String SOURCE = "https://github.com/LordDetson/secrets-of-great-art";
    private static final String MAILTO = "mailto:babanin.dima@gmail.com";
    private static final Pattern DRAFT = Pattern.compile(Pattern.quote(MAILTO + "?game-action=")
        + "(feedback|bug)&lang=(ru|en)(?:&scene=([1-9][0-9]?|100))?");

    private ExternalLinks() {}

    static boolean allows(String url, String method, boolean mainFrame, boolean gesture, boolean redirect) {
        return isTrusted(method, mainFrame, gesture, redirect)
            && (SUPPORT_RU.equals(url) || SUPPORT_EN.equals(url) || SOURCE.equals(url));
    }

    static String mailDraft(String url, String method, boolean mainFrame, boolean gesture, boolean redirect,
                            String version) {
        if (url == null || !isTrusted(method, mainFrame, gesture, redirect)) return null;
        final Matcher draft = DRAFT.matcher(url);
        if (!draft.matches()) return null;
        final boolean bug = "bug".equals(draft.group(1));
        final boolean russian = "ru".equals(draft.group(2));
        final String scene = draft.group(3);
        if (!bug && scene != null) return null;
        final String title = russian ? "Секреты великого искусства" : "Secrets of Great Art";
        final String kind = russian ? (bug ? "Сообщение об ошибке" : "Отзыв") : (bug ? "Bug report" : "Feedback");
        String body = russian ? "Здравствуйте!\n\nМой отзыв об игре:\n" : "Hello,\n\nMy feedback about the game:\n";
        if (bug) {
            body = russian
                ? "Здравствуйте!\n\nЧто произошло?\n\nЧто вы ожидали?\n\nКак повторить ошибку?\n\n"
                : "Hello,\n\nWhat happened?\n\nWhat did you expect?\n\nHow can we reproduce the issue?\n\n";
            if (version != null) body += (russian ? "Версия игры: " : "Game version: ") + version + "\n";
            if (scene != null) body += (russian ? "Сцена " : "Scene ") + scene + "\n";
        }
        return MAILTO + "?subject=" + encode(title + " — " + kind)
            + "&body=" + encode(body.replaceAll("\\r\\n|\\r|\\n", "\r\n"));
    }

    private static boolean isTrusted(String method, boolean mainFrame, boolean gesture, boolean redirect) {
        return mainFrame && gesture && !redirect && "GET".equals(method);
    }

    private static String encode(String text) {
        try {
            return URLEncoder.encode(text, "UTF-8").replace("+", "%20");
        } catch (UnsupportedEncodingException impossible) {
            throw new AssertionError(impossible);
        }
    }
}
