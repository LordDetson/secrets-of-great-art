package art.ramoi.letter;

final class ExternalLinks {
    private static final String SUPPORT = "https://lorddetson.github.io/?lang=ru";
    private static final String SOURCE = "https://github.com/LordDetson/secrets-of-great-art";

    private ExternalLinks() {}

    static boolean allows(String url, String method, boolean mainFrame, boolean gesture, boolean redirect) {
        return mainFrame && gesture && !redirect && "GET".equals(method)
            && (SUPPORT.equals(url) || SOURCE.equals(url));
    }
}
