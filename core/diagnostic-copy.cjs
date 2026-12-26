const words={
  'ru-RU':{
    title:'Диагностика',send:'Отправить логи',period:'Период отчёта',hour:'Последний час',day:'24 часа',week:'7 дней',cancel:'Отмена',
    help:'Только с подтверждением: ник канала, версия, подключение, события очереди и клипов. Ники участников и ID клипов заменяются псевдонимами на один отчёт. Без токенов, чата, ссылок и списка людей. Доступ только владельцу fermionaplay.win, хранение 30 дней.',
    confirm:'Отправить отчёт на fermionaplay.win?\nКанал: %1\nПериод: %2 ч\nСобытий: %3\n\nНик канала, версия, состояние, события очереди и клипов. Ники участников и ID клипов заменяются псевдонимами на один отчёт. Без токенов, чата, ссылок и списка людей. Доступ только владельцу сайта, хранение 30 дней. История до обновления может быть неполной.',
    busy:'Подготовка / отправка отчёта…',sent:'Отчёт отправлен. Номер можно скопировать:',
    error:'Не удалось отправить отчёт. Данные приложения не изменены. Проверьте интернет и повторите позже.',
    channel_required:'Сначала настройте канал Twitch. Не удалось определить ник для отчёта.',
    rate_limited:'Слишком много отчётов. Повторите через час.',
    unavailable:'Средство диагностики недоступно. Переустановите актуальную версию приложения; база сохранится.',
    copy:'Скопировать номер отчёта',copied:'Номер отчёта скопирован',
  },
  'uk-UA':{
    title:'Діагностика',send:'Надіслати логи',period:'Період звіту',hour:'Остання година',day:'24 години',week:'7 днів',cancel:'Скасувати',
    help:'Лише після підтвердження: нік каналу, версія, стан з’єднання, події черги та кліпів. Ніки учасників та ID кліпів замінюються псевдонімами на один звіт. Без токенів, чату, посилань і списку людей. Доступ лише власнику fermionaplay.win, зберігання 30 днів.',
    confirm:'Надіслати звіт на fermionaplay.win?\nКанал: %1\nПеріод: %2 год\nПодій: %3\n\nНік каналу, версія, стан, події черги та кліпів. Ніки учасників та ID кліпів замінюються псевдонімами на один звіт. Без токенів, чату, посилань і списку людей. Доступ лише власнику сайту, зберігання 30 днів. Історія до оновлення може бути неповною.',
    busy:'Підготовка / надсилання звіту…',sent:'Звіт надіслано. Номер можна скопіювати:',
    error:'Не вдалося надіслати звіт. Дані застосунку не змінені. Перевірте інтернет і повторіть пізніше.',
    channel_required:'Спочатку налаштуйте канал Twitch. Не вдалося визначити нік для звіту.',
    rate_limited:'Забагато звітів. Повторіть за годину.',
    unavailable:'Засіб діагностики недоступний. Перевстановіть актуальну версію застосунку; база збережеться.',
    copy:'Скопіювати номер звіту',copied:'Номер звіту скопійовано',
  },
  'en-US':{
    title:'Diagnostics',send:'Send logs',period:'Report period',hour:'Last hour',day:'24 hours',week:'7 days',cancel:'Cancel',
    help:'Sent only after confirmation: channel name, version, connection, queue and clip events. Participant names and clip IDs use aliases unique to each report. No tokens, chat, links or people list. Only the fermionaplay.win owner has access. Reports are kept for 30 days.',
    confirm:'Send this report to fermionaplay.win?\nChannel: %1\nPeriod: %2 hours\nEvents: %3\n\nChannel name, version, state, queue and clip events. Participant names and clip IDs use aliases unique to each report. No tokens, chat, links or people list. Only the site owner has access. Reports are kept for 30 days. History before the update may be incomplete.',
    busy:'Preparing / sending report…',sent:'Report sent. You can copy its reference:',
    error:'Could not send the report. App data is unchanged. Check your connection and try again later.',
    channel_required:'Set up your Twitch channel first. No channel name is available for this report.',
    rate_limited:'Too many reports. Try again in an hour.',
    unavailable:'Diagnostics are unavailable. Reinstall the latest app version; your database is preserved.',
    copy:'Copy report reference',copied:'Report reference copied',
  }
};
module.exports=words;
