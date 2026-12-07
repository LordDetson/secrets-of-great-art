(() => {
  'use strict';

  const strings = {
    ru: {
      transitionError: 'Не удалось сохранить переход',
      transitionHelp: 'Все находки сохранены. Повторите переход или вернитесь в меню.',
      progressError: 'Не удалось сохранить прогресс',
      progressHelp: 'Повторите попытку. Прежнее сохранение доступно.',
      cancel: 'Отмена',
      retry: 'Повторить',
      restartQuestion: 'Начать заново?',
      restartWarning: 'Текущий прогресс будет стёрт.',
      restart: 'Начать заново',
      artworkNote: 'Репродукции из открытой коллекции музея. Письмо и ключ нарисованы для игры.',
      musicLicense: 'Лицензия музыки · CC BY 4.0',
      musicEdits: 'Записи обрезаны, выровнены по громкости и преобразованы в Ogg Vorbis. В игре композиции сменяют друг друга плавно.',
      source: 'Исходный код на GitHub',
      openSource: 'Игра с открытым исходным кодом',
      sourceLicense: 'Исходный код распространяется по лицензии GNU GPL версии 3 или более поздней.',
      music: 'Музыка',
      artwork: 'Иллюстрации',
      about: 'Об игре',
      close: 'Закрыть',
      musicPaused: 'Музыка не играет',
      effects: 'Звуки',
      on: 'Вкл.',
      off: 'Выкл.',
      settingsError: 'Не удалось сохранить настройку. Повторите попытку.',
      settings: 'Настройки',
      language: 'Язык',
      automatic: 'Как на телефоне',
      resume: 'Продолжить',
      start: 'Начать',
      support: 'Поддержать автора',
      feedback: 'Обратная связь',
      leaveFeedback: 'Оставить отзыв',
      reportBug: 'Сообщить об ошибке',
      mailFallback: 'Если почтовое приложение не открылось, скопируйте адрес:',
      scene: number => `Сцена ${number} из 10`,
      journal: (chapter, total) => `Дневник Юли · Глава ${chapter} из ${total}`,
      compare: 'Сравнить картины',
      openArtwork: 'Открыть картину',
      menu: 'В меню',
      epilogue: 'Эпилог',
      epilogueTitle: 'Имя в альбоме',
      hint: 'Подсказка',
      original: 'Оригинал',
      copy: 'Рабочая копия',
      found: (count, total) => `Найдено ${count} из ${total}`,
      finished: 'Все детали найдены.',
      foundItem: name => `Найдено — ${name}`,
      imageError: 'Не удалось открыть картину. Вернитесь в меню и откройте её снова.'
    },
    en: {
      transitionError: 'Could not save the scene transition',
      transitionHelp: 'All your finds are saved. Try again or return to the menu.',
      progressError: 'Could not save your progress',
      progressHelp: 'Try again. Your previous save is still available.',
      cancel: 'Cancel',
      retry: 'Retry',
      restartQuestion: 'Start over?',
      restartWarning: 'Your current progress will be erased.',
      restart: 'Start over',
      artworkNote: 'Artwork reproductions come from the museum’s open collection. The letter and key were drawn for the game.',
      musicLicense: 'Music license · CC BY 4.0',
      musicEdits: 'The recordings were trimmed, adjusted to a consistent volume, and converted to Ogg Vorbis. Tracks crossfade in the game.',
      source: 'Source code on GitHub',
      openSource: 'Open-source game',
      sourceLicense: 'The source code is distributed under the GNU GPL, version 3 or later.',
      music: 'Music',
      artwork: 'Artwork',
      about: 'About',
      close: 'Close',
      musicPaused: 'No music playing',
      effects: 'Sound effects',
      on: 'On',
      off: 'Off',
      settingsError: 'Could not save the setting. Try again.',
      settings: 'Settings',
      language: 'Language',
      automatic: 'Same as phone',
      resume: 'Continue',
      start: 'Start',
      support: 'Support the author',
      feedback: 'Feedback',
      leaveFeedback: 'Leave feedback',
      reportBug: 'Report a bug',
      mailFallback: 'If your email app did not open, copy this address:',
      scene: number => `Scene ${number} of 10`,
      journal: (chapter, total) => `Yulia’s Journal · Chapter ${chapter} of ${total}`,
      compare: 'Compare paintings',
      openArtwork: 'Open painting',
      menu: 'Menu',
      epilogue: 'Epilogue',
      epilogueTitle: 'A Name in the Album',
      hint: 'Hint',
      original: 'Original',
      copy: 'Working copy',
      found: (count, total) => `Found ${count} of ${total}`,
      finished: 'All details found.',
      foundItem: name => `Found — ${name}`,
      imageError: 'Could not open the painting. Return to the menu and open it again.'
    }
  };

  const preferenceKey = 'letter-language';
  const choices = ['auto', 'ru', 'en'];

  function createSettings(bridge, storage, locale) {
    const phoneLocale = bridge?.deviceLanguage() || locale;
    const defaultLanguage = /^ru(?:-|$)/i.test(phoneLocale) ? 'ru' : 'en';
    let preference = 'auto';
    try {
      const saved = bridge ? bridge.load() : storage?.getItem(preferenceKey);
      if (choices.includes(saved)) preference = saved;
    } catch {
      // The phone language remains available if the preference cannot be read.
    }

    return {
      get preference() { return preference; },
      get language() { return preference === 'auto' ? defaultLanguage : preference; },
      get strings() { return strings[this.language]; },
      set(value) {
        if (!choices.includes(value)) return false;
        try {
          if (bridge) {
            if (!bridge.commit(value)) return false;
          } else {
            if (!storage) return false;
            storage.setItem(preferenceKey, value);
          }
          preference = value;
          return true;
        } catch {
          return false;
        }
      }
    };
  }

  globalThis.LetterI18n = { createSettings };
})();
