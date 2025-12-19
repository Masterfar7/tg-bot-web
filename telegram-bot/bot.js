const TelegramBot = require('node-telegram-bot-api');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');

const BOT_TOKEN = '8404837013:AAG9lxrPMXAmQ88ubeHLtjRdYobo-K_UKLg';
const dbPath = path.join(__dirname, '../events.db');
const db = new sqlite3.Database(dbPath);

const bot = new TelegramBot(BOT_TOKEN, { polling: true });

const userMessages = new Map();

function saveUserMessage(chatId, messageId) {
  if (!userMessages.has(chatId)) {
    userMessages.set(chatId, []);
  }
  const messages = userMessages.get(chatId);
  messages.push(messageId);
  if (messages.length > 10) {
    messages.splice(0, messages.length - 10);
  }
}

async function deletePreviousMessages(chatId) {
  if (!userMessages.has(chatId)) return;
  const messages = userMessages.get(chatId);
  for (const messageId of messages) {
    try {
      await bot.deleteMessage(chatId, messageId);
    } catch (err) {}
  }
  userMessages.delete(chatId);
}

function createNavigationKeyboard(currentIndex, totalEvents, eventId) {
  const keyboard = [];
  const navButtons = [];
  
  if (currentIndex > 0) {
    navButtons.push({ 
      text: '◀', 
      callback_data: `event_${eventId}_prev_${currentIndex - 1}` 
    });
  }
  
  navButtons.push({ 
    text: `${currentIndex + 1}/${totalEvents}`, 
    callback_data: 'position_indicator' 
  });
  
  if (currentIndex < totalEvents - 1) {
    navButtons.push({ 
      text: '▶', 
      callback_data: `event_${eventId}_next_${currentIndex + 1}` 
    });
  }
  
  if (navButtons.length > 0) {
    keyboard.push(navButtons);
  }
  
  keyboard.push([{ 
    text: 'Подробнее о событии', 
    callback_data: `details_${eventId}` 
  }]);
  
  keyboard.push([{ 
    text: 'В главное меню', 
    callback_data: 'back_to_main' 
  }]);
  
  return { inline_keyboard: keyboard };
}

function createMainMenuKeyboard() {
  return {
    inline_keyboard: [
      [{ text: 'Показать все события', callback_data: 'all_events' }],
      [{ text: 'Ближайшие события', callback_data: 'filter_menu' }],
      [{ text: 'Помощь', callback_data: 'help' }]
    ]
  };
}

function formatDate(dateString) {
  try {
    const dateObj = new Date(dateString);
    if (isNaN(dateObj.getTime())) {
      return dateString;
    }
    return dateObj.toLocaleString('ru-RU', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return dateString;
  }
}

bot.onText(/\/start/, async (msg) => {
  await deletePreviousMessages(msg.chat.id);
  const response = await bot.sendMessage(msg.chat.id, 'EventHub Bot\nВыберите действие:', {
    reply_markup: createMainMenuKeyboard()
  });
  saveUserMessage(msg.chat.id, response.message_id);
});

bot.on('callback_query', async (q) => {
  const chatId = q.message.chat.id;
  const messageId = q.message.message_id;
  const data = q.data;
  
  try {
    if (data === 'back_to_main') {
      await deletePreviousMessages(chatId);
      const response = await bot.sendMessage(chatId, 'EventHub Bot\nВыберите действие:', {
        reply_markup: createMainMenuKeyboard()
      });
      saveUserMessage(chatId, response.message_id);
      await bot.answerCallbackQuery(q.id);
      return;
    }
    
    if (data === 'help') {
      await deletePreviousMessages(chatId);
      const response = await bot.sendMessage(chatId,
        `EventHub Bot - Помощь\n\n` +
        `Как пользоваться:\n` +
        `• Используйте кнопки ◀ ▶ для навигации между событиями\n` +
        `• Нажмите "Подробнее о событии" для подробной информации\n` +
        `• Используйте фильтры для поиска событий по дате\n\n` +
        `Команды:\n` +
        `/start - Главное меню\n` +
        `/filters - Фильтры по дате`,
        {
          reply_markup: {
            inline_keyboard: [
              [{ text: 'Назад', callback_data: 'back_to_main' }]
            ]
          }
        }
      );
      saveUserMessage(chatId, response.message_id);
      await bot.answerCallbackQuery(q.id);
      return;
    }
    
    if (data === 'filter_menu') {
      await deletePreviousMessages(chatId);
      const response = await bot.sendMessage(chatId, 'Выберите период для фильтрации:', {
        reply_markup: {
          inline_keyboard: [
            [{ text: 'Сегодня', callback_data: 'today' }],
            [{ text: 'На этой неделе', callback_data: 'week' }],
            [{ text: 'В этом месяце', callback_data: 'month' }],
            [{ text: 'Назад', callback_data: 'back_to_main' }]
          ]
        }
      });
      saveUserMessage(chatId, response.message_id);
      await bot.answerCallbackQuery(q.id);
      return;
    }
    
    if (data.includes('_prev_') || data.includes('_next_')) {
      const parts = data.split('_');
      const eventId = parts[1];
      const newIndex = parseInt(parts[3]);
      
      db.all(`
        SELECT id, title, datetime as event_date, location, minPrice as min_price, poster_url
        FROM events
        ORDER BY datetime ASC
      `, [], async (err, events) => {
        if (err || !events || events.length === 0) {
          await bot.answerCallbackQuery(q.id, { 
            text: 'Данные не найдены' 
          });
          return;
        }
        
        if (newIndex < 0 || newIndex >= events.length) {
          await bot.answerCallbackQuery(q.id);
          return;
        }
        
        const event = events[newIndex];
        const caption = 
`${event.title}

${formatDate(event.event_date)}
${event.location}
от ${event.min_price} ₽`;

        try {
          await bot.editMessageMedia(
            {
              type: 'photo',
              media: event.poster_url,
              caption: caption
            },
            {
              chat_id: chatId,
              message_id: messageId,
              reply_markup: createNavigationKeyboard(newIndex, events.length, event.id)
            }
          );
          saveUserMessage(chatId, messageId);
        } catch (err) {
          await deletePreviousMessages(chatId);
          const response = await bot.sendPhoto(chatId, event.poster_url, {
            caption: caption,
            reply_markup: createNavigationKeyboard(newIndex, events.length, event.id)
          });
          saveUserMessage(chatId, response.message_id);
        }
        
        await bot.answerCallbackQuery(q.id);
      });
      return;
    }
    
    if (data.startsWith('details_')) {
      const eventId = data.replace('details_', '');
      await deletePreviousMessages(chatId);
      
      db.get(`
        SELECT id, title, datetime as event_date, location, address, ageLimit, 
               minPrice as min_price, type, description, poster_url
        FROM events
        WHERE id = ?
      `, [eventId], async (err, event) => {
        if (err || !event) {
          await bot.answerCallbackQuery(q.id, { text: 'Событие не найдено' });
          return;
        }
        
        const webUrl = `http://localhost:3000/events/${event.id}`;
        const detailsMessage = 
`${event.title}

Дата и время: ${formatDate(event.event_date)}
Место: ${event.location}
Адрес: ${event.address}
Тип: ${event.type}
Возрастное ограничение: ${event.ageLimit}+
Цена: от ${event.min_price} ₽

Описание:
${event.description || 'Описание отсутствует'}

Веб-версия: ${webUrl}`;

        try {
          const response = await bot.sendPhoto(chatId, event.poster_url, {
            caption: detailsMessage,
            reply_markup: {
              inline_keyboard: [
                [{ text: 'Назад к просмотру', callback_data: `back_to_view_${eventId}` }],
                [{ text: 'В главное меню', callback_data: 'back_to_main' }]
              ]
            }
          });
          saveUserMessage(chatId, response.message_id);
        } catch {
          const response = await bot.sendMessage(chatId, detailsMessage, {
            reply_markup: {
              inline_keyboard: [
                [{ text: 'Назад к просмотру', callback_data: `back_to_view_${eventId}` }],
                [{ text: 'В главное меню', callback_data: 'back_to_main' }]
              ]
            }
          });
          saveUserMessage(chatId, response.message_id);
        }
        
        await bot.answerCallbackQuery(q.id);
      });
      return;
    }
    
    if (data.startsWith('back_to_view_')) {
      const eventId = data.replace('back_to_view_', '');
      await deletePreviousMessages(chatId);
      
      db.all(`
        SELECT id, title, datetime as event_date, location, minPrice as min_price, poster_url
        FROM events
        ORDER BY datetime ASC
      `, [], async (err, events) => {
        if (err || !events) {
          await bot.answerCallbackQuery(q.id, { text: 'Ошибка загрузки' });
          return;
        }
        
        const eventIndex = events.findIndex(e => e.id == eventId);
        if (eventIndex === -1) {
          await bot.answerCallbackQuery(q.id, { text: 'Событие не найдено' });
          return;
        }
        
        const event = events[eventIndex];
        const caption = 
`${event.title}

${formatDate(event.event_date)}
${event.location}
от ${event.min_price} ₽`;

        const response = await bot.sendPhoto(chatId, event.poster_url, {
          caption: caption,
          reply_markup: createNavigationKeyboard(eventIndex, events.length, event.id)
        });
        saveUserMessage(chatId, response.message_id);
        
        await bot.answerCallbackQuery(q.id);
      });
      return;
    }
    
    let sql = '';
    let messageText = '';
    
    if (data === 'all_events') {
      sql = `
        SELECT id, title, datetime as event_date, location, minPrice as min_price, poster_url
        FROM events
        ORDER BY datetime ASC
      `;
      messageText = 'Все события:';
    } else if (data === 'today') {
      sql = `
        SELECT id, title, datetime as event_date, location, minPrice as min_price, poster_url
        FROM events
        WHERE date(datetime) = date('now')
        ORDER BY datetime ASC
      `;
      messageText = 'События на сегодня:';
    } else if (data === 'week') {
      sql = `
        SELECT id, title, datetime as event_date, location, minPrice as min_price, poster_url
        FROM events
        WHERE datetime BETWEEN date('now') AND date('now', '+7 days')
        ORDER BY datetime ASC
      `;
      messageText = 'События на этой неделе:';
    } else if (data === 'month') {
      sql = `
        SELECT id, title, datetime as event_date, location, minPrice as min_price, poster_url
        FROM events
        WHERE datetime BETWEEN date('now') AND date('now', '+1 month')
        ORDER BY datetime ASC
      `;
      messageText = 'События в этом месяце:';
    }
    
    if (!sql) {
      await bot.answerCallbackQuery(q.id, { text: 'Неизвестная команда' });
      return;
    }
    
    await bot.answerCallbackQuery(q.id, { text: 'Загружаю события...' });
    await deletePreviousMessages(chatId);
    
    db.all(sql, [], async (err, rows) => {
      if (err) {
        const response = await bot.sendMessage(chatId, `Ошибка БД: ${err.message}`);
        saveUserMessage(chatId, response.message_id);
        return;
      }

      if (!rows || rows.length === 0) {
        const response = await bot.sendMessage(chatId, 'Событий не найдено', {
          reply_markup: {
            inline_keyboard: [
              [{ text: 'Назад', callback_data: data === 'all_events' ? 'back_to_main' : 'filter_menu' }]
            ]
          }
        });
        saveUserMessage(chatId, response.message_id);
        return;
      }

      const firstEvent = rows[0];
      const caption = 
`${firstEvent.title}

${formatDate(firstEvent.event_date)}
${firstEvent.location}
от ${firstEvent.min_price} ₽`;

      try {
        const photoMsg = await bot.sendPhoto(chatId, firstEvent.poster_url, {
          caption: caption,
          reply_markup: createNavigationKeyboard(0, rows.length, firstEvent.id)
        });
        saveUserMessage(chatId, photoMsg.message_id);
      } catch {
        const textMsg = await bot.sendMessage(chatId, caption, {
          reply_markup: createNavigationKeyboard(0, rows.length, firstEvent.id)
        });
        saveUserMessage(chatId, textMsg.message_id);
      }
      
      const headerMsg = await bot.sendMessage(chatId, messageText + ` (${rows.length} событий)`, {
        reply_markup: {
          inline_keyboard: [
            [{ text: 'Изменить фильтр', callback_data: 'filter_menu' }],
            [{ text: 'В главное меню', callback_data: 'back_to_main' }]
          ]
        }
      });
      saveUserMessage(chatId, headerMsg.message_id);
    });
    
  } catch (error) {
    console.error('Ошибка:', error);
    await bot.answerCallbackQuery(q.id, { text: 'Произошла ошибка' });
    const response = await bot.sendMessage(chatId, 'Произошла ошибка. Попробуйте снова или нажмите /start');
    saveUserMessage(chatId, response.message_id);
  }
});

bot.onText(/\/help/, async (msg) => {
  await deletePreviousMessages(msg.chat.id);
  const response = await bot.sendMessage(msg.chat.id,
    `EventHub Bot - Помощь\n\n` +
    `Как пользоваться:\n` +
    `• Используйте кнопки ◀ ▶ для навигации между событиями\n` +
    `• Нажмите "Подробнее о событии" для подробной информации\n` +
    `• Используйте фильтры для поиска событий по дате\n\n` +
    `Команды:\n` +
    `/start - Главное меню\n` +
    `/filters - Фильтры по дате`
  );
  saveUserMessage(msg.chat.id, response.message_id);
});

bot.onText(/\/filters/, async (msg) => {
  await deletePreviousMessages(msg.chat.id);
  const response = await bot.sendMessage(msg.chat.id, 'Выберите период для фильтрации:', {
    reply_markup: {
      inline_keyboard: [
        [{ text: 'Сегодня', callback_data: 'today' }],
        [{ text: 'На этой неделе', callback_data: 'week' }],
        [{ text: 'В этом месяце', callback_data: 'month' }],
        [{ text: 'В главное меню', callback_data: 'back_to_main' }]
      ]
    }
  });
  saveUserMessage(msg.chat.id, response.message_id);
});

console.log('Бот запущен!');