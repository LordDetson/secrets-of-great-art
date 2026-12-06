package art.ramoi.letter;

import android.content.SharedPreferences;
import java.lang.reflect.Constructor;
import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

public final class ProgressStoreCheck {
    private static final class PreferenceFile {
        private final Map<String, Object> disk = new HashMap<>();
        private boolean writesSucceed = true;

        SharedPreferences reopen() {
            final Map<String, Object> cache = new HashMap<>(disk);
            return (SharedPreferences) Proxy.newProxyInstance(ProgressStoreCheck.class.getClassLoader(),
                new Class<?>[] {SharedPreferences.class}, (proxy, method, values) -> {
                    switch (method.getName()) {
                        case "getString":
                        case "getInt": return cache.getOrDefault(values[0], values[1]);
                        case "edit": return editor(cache);
                        default: throw new AssertionError(method.getName());
                    }
                });
        }

        private SharedPreferences.Editor editor(Map<String, Object> cache) {
            final Map<String, Object> pending = new HashMap<>();
            return (SharedPreferences.Editor) Proxy.newProxyInstance(ProgressStoreCheck.class.getClassLoader(),
                new Class<?>[] {SharedPreferences.Editor.class}, (proxy, method, values) -> {
                    switch (method.getName()) {
                        case "putString":
                        case "putInt":
                            pending.put((String) values[0], values[1]);
                            return proxy;
                        case "commit":
                            cache.putAll(pending);
                            if (!writesSucceed) return false;
                            disk.clear();
                            disk.putAll(cache);
                            return true;
                        default: throw new AssertionError(method.getName());
                    }
                });
        }
    }

    private static GameActivity.ProgressStore reopenProcess(PreferenceFile progress, PreferenceFile audio)
        throws Exception {
        final Constructor<GameActivity.ProgressStore> constructor = GameActivity.ProgressStore.class
            .getDeclaredConstructor(SharedPreferences.class, SharedPreferences.class);
        constructor.setAccessible(true);
        return constructor.newInstance(progress.reopen(), audio.reopen());
    }

    private static void require(boolean condition, String failure) {
        if (!condition) throw new AssertionError(failure);
    }

    public static void main(String[] args) throws Exception {
        final PreferenceFile progressFile = new PreferenceFile();
        final PreferenceFile audioFile = new PreferenceFile();
        final SharedPreferences game = progressFile.reopen();
        final SharedPreferences audio = audioFile.reopen();
        final GameActivity.ProgressStore first = GameActivity.ProgressStore.shared(game, audio);
        require(first.commit("initial") && first.commitAudioSettings(3), "Could not seed progress and audio.");
        progressFile.writesSucceed = false;
        audioFile.writesSucceed = false;
        require(!first.commit("failed-progress"), "A failed progress write was confirmed.");
        require("failed-progress".equals(game.getString("progress", null)), "Mock should retain failed progress in cache.");
        require("initial".equals(GameActivity.ProgressStore.shared(game, audio).load()),
            "Activity recreation exposed failed progress.");
        progressFile.writesSucceed = true;
        audioFile.writesSucceed = true;
        require(first.commitAudioSettings(2), "Couldn't save the audio setting after the progress failure.");
        final GameActivity.ProgressStore afterAudioSave = reopenProcess(progressFile, audioFile);
        final List<String> failures = new ArrayList<>();
        if (!"initial".equals(afterAudioSave.load())) failures.add("Audio save persisted failed progress.");
        require(afterAudioSave.loadAudioSettings() == 2, "Audio commit did not reach disk.");

        progressFile.writesSucceed = false;
        audioFile.writesSucceed = false;
        require(!afterAudioSave.commitAudioSettings(1), "A failed audio write was confirmed.");
        require(afterAudioSave.loadAudioSettings() == 2, "The running store exposed failed audio settings.");
        progressFile.writesSucceed = true;
        audioFile.writesSucceed = true;
        require(afterAudioSave.commit("confirmed"), "Couldn't save progress after the audio failure.");
        final GameActivity.ProgressStore afterProgressSave = reopenProcess(progressFile, audioFile);
        if (afterProgressSave.loadAudioSettings() != 2) failures.add("Progress save persisted failed audio settings.");
        require("confirmed".equals(afterProgressSave.load()), "Progress commit did not reach disk.");
        require(!afterProgressSave.commitAudioSettings(4), "Out-of-range audio flags were accepted.");
        require(failures.isEmpty(), String.join(" ", failures));
        System.out.println("Progress and audio stay durable across Activity recreation, failures and fresh process reads.");
    }
}
