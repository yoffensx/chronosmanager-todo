import { ru, enUS, es, de, fr, pl, type Locale } from "date-fns/locale"
import { useSettings, getStoredLocale, type LocaleKey } from "@/shared/lib/theme"
import type { Priority, Recurrence, ColumnKind } from "@/shared/lib/types"

/**
 * Словарь переводов UI в формате «ключ → перевод по локалям».
 * Такой формат удобно расширять: все языки одной строки видны рядом.
 */
type Entry = Record<LocaleKey, string>

const DICT = {
  // --- Навигация / общее ---
  calendar: { ru: "Календарь", en: "Calendar", es: "Calendario", de: "Kalender", fr: "Calendrier", pl: "Kalendarz" },
  stats: { ru: "Статистика", en: "Statistics", es: "Estadísticas", de: "Statistiken", fr: "Statistiques", pl: "Statystyki" },
  archive: { ru: "Архив", en: "Archive", es: "Archivo", de: "Archiv", fr: "Archives", pl: "Archiwum" },
  settings: { ru: "Настройки", en: "Settings", es: "Ajustes", de: "Einstellungen", fr: "Paramètres", pl: "Ustawienia" },
  boards: { ru: "Доски", en: "Boards", es: "Tableros", de: "Boards", fr: "Tableaux", pl: "Tablice" },
  addBoard: { ru: "Добавить доску", en: "Add board", es: "Añadir tablero", de: "Board hinzufügen", fr: "Ajouter un tableau", pl: "Dodaj tablicę" },
  boardName: { ru: "Название доски", en: "Board name", es: "Nombre del tablero", de: "Board-Name", fr: "Nom du tableau", pl: "Nazwa tablicy" },
  newBoard: { ru: "Новая доска", en: "New board", es: "Nuevo tablero", de: "Neues Board", fr: "Nouveau tableau", pl: "Nowa tablica" },
  loading: { ru: "Загрузка…", en: "Loading…", es: "Cargando…", de: "Wird geladen…", fr: "Chargement…", pl: "Ładowanie…" },
  signOut: { ru: "Выйти", en: "Sign out", es: "Cerrar sesión", de: "Abmelden", fr: "Se déconnecter", pl: "Wyloguj" },
  boardMenu: { ru: "Меню доски", en: "Board menu", es: "Menú del tablero", de: "Board-Menü", fr: "Menu du tableau", pl: "Menu tablicy" },
  deleteBoard: { ru: "Удалить доску", en: "Delete board", es: "Eliminar tablero", de: "Board löschen", fr: "Supprimer le tableau", pl: "Usuń tablicę" },
  moveBoard: { ru: "Переместить доску", en: "Move board", es: "Mover tablero", de: "Board verschieben", fr: "Déplacer le tableau", pl: "Przenieś tablicę" },
  openMenu: { ru: "Потяните, чтобы открыть меню", en: "Pull to open menu", es: "Desliza para abrir el menú", de: "Zum Öffnen ziehen", fr: "Tirez pour ouvrir le menu", pl: "Pociągnij, aby otworzyć menu" },
  color: { ru: "Цвет", en: "Color", es: "Color", de: "Farbe", fr: "Couleur", pl: "Kolor" },
  close: { ru: "Закрыть", en: "Close", es: "Cerrar", de: "Schließen", fr: "Fermer", pl: "Zamknij" },

  // --- Настройки ---
  appearance: { ru: "Внешний вид", en: "Appearance", es: "Apariencia", de: "Erscheinungsbild", fr: "Apparence", pl: "Wygląd" },
  appearanceDesc: { ru: "Настройте тему, акцент и фон под себя", en: "Customize theme, accent and background", es: "Personaliza el tema, el acento y el fondo", de: "Passe Thema, Akzent und Hintergrund an", fr: "Personnalisez le thème, l'accent et l'arrière-plan", pl: "Dostosuj motyw, akcent i tło" },
  presets: { ru: "Пресеты", en: "Presets", es: "Preajustes", de: "Voreinstellungen", fr: "Préréglages", pl: "Ustawienia wstępne" },
  theme: { ru: "Тема", en: "Theme", es: "Tema", de: "Thema", fr: "Thème", pl: "Motyw" },
  accent: { ru: "Акцент", en: "Accent", es: "Acento", de: "Akzent", fr: "Accent", pl: "Akcent" },
  background: { ru: "Фон", en: "Background", es: "Fondo", de: "Hintergrund", fr: "Arrière-plan", pl: "Tło" },
  fontSize: { ru: "Размер шрифта", en: "Font size", es: "Tamaño de fuente", de: "Schriftgröße", fr: "Taille de police", pl: "Rozmiar czcionki" },
  language: { ru: "Язык", en: "Language", es: "Idioma", de: "Sprache", fr: "Langue", pl: "Język" },
  reset: { ru: "Сбросить по умолчанию", en: "Reset to defaults", es: "Restablecer valores", de: "Auf Standard zurücksetzen", fr: "Réinitialiser par défaut", pl: "Przywróć domyślne" },
  preview: { ru: "Предпросмотр", en: "Preview", es: "Vista previa", de: "Vorschau", fr: "Aperçu", pl: "Podgląd" },
  sampleTask: { ru: "Пример задачи", en: "Sample task", es: "Tarea de ejemplo", de: "Beispielaufgabe", fr: "Tâche exemple", pl: "Przykładowe zadanie" },
  sampleDesc: { ru: "Так выглядят карточки и кнопки с текущими настройками.", en: "This is how cards and buttons look with current settings.", es: "Así se ven las tarjetas y los botones con la configuración actual.", de: "So sehen Karten und Schaltflächen mit den aktuellen Einstellungen aus.", fr: "Voici à quoi ressemblent les cartes et les boutons avec les réglages actuels.", pl: "Tak wyglądają karty i przyciski przy obecnych ustawieniach." },
  primaryButton: { ru: "Кнопка", en: "Button", es: "Botón", de: "Schaltfläche", fr: "Bouton", pl: "Przycisk" },
  hotkeys: { ru: "Горячие клавиши", en: "Keyboard shortcuts", es: "Atajos de teclado", de: "Tastenkürzel", fr: "Raccourcis clavier", pl: "Skróty klawiszowe" },
  hotkeysDesc: { ru: "Нажмите на клавишу справа и задайте новую комбинацию.", en: "Click a key on the right and press a new combination.", es: "Haz clic en una tecla a la derecha y pulsa una nueva combinación.", de: "Klicke rechts auf eine Taste und drücke eine neue Kombination.", fr: "Cliquez sur une touche à droite et appuyez sur une nouvelle combinaison.", pl: "Kliknij klawisz po prawej i naciśnij nową kombinację." },
  rebind: { ru: "Изменить", en: "Rebind", es: "Reasignar", de: "Neu belegen", fr: "Réassigner", pl: "Zmień przypisanie" },
  pressKeys: { ru: "Нажмите клавиши…", en: "Press keys…", es: "Pulsa las teclas…", de: "Tasten drücken…", fr: "Appuyez sur les touches…", pl: "Naciśnij klawisze…" },
  conflict: { ru: "Конфликт", en: "Conflict", es: "Conflicto", de: "Konflikt", fr: "Conflit", pl: "Konflikt" },

  // Пресеты
  presetV0: { ru: "v0 Оранжевый", en: "v0 Orange", es: "v0 Naranja", de: "v0 Orange", fr: "v0 Orange", pl: "v0 Pomarańczowy" },
  presetGlassBlue: { ru: "Стекло · Синее", en: "Glass · Blue", es: "Cristal · Azul", de: "Glas · Blau", fr: "Verre · Bleu", pl: "Szkło · Niebieskie" },
  presetNeonPink: { ru: "Неон · Розовый", en: "Neon · Pink", es: "Neón · Rosa", de: "Neon · Pink", fr: "Néon · Rose", pl: "Neon · Różowy" },
  presetEmerald: { ru: "Изумруд", en: "Emerald", es: "Esmeralda", de: "Smaragd", fr: "Émeraude", pl: "Szmaragd" },
  presetPaper: { ru: "Светлый минимал", en: "Light minimal", es: "Minimal claro", de: "Hell minimal", fr: "Minimal clair", pl: "Jasny minimal" },
  presetCyanGlass: { ru: "Стекло · Бирюза", en: "Glass · Cyan", es: "Cristal · Turquesa", de: "Glas · Türkis", fr: "Verre · Cyan", pl: "Szkło · Turkus" },

  // Темы
  themeDark: { ru: "Тёмная", en: "Dark", es: "Oscuro", de: "Dunkel", fr: "Sombre", pl: "Ciemny" },
  themeLight: { ru: "Светлая", en: "Light", es: "Claro", de: "Hell", fr: "Clair", pl: "Jasny" },
  themeGlass: { ru: "Стекло (iOS)", en: "Glass (iOS)", es: "Cristal (iOS)", de: "Glas (iOS)", fr: "Verre (iOS)", pl: "Szkło (iOS)" },

  // Фон
  bgSolid: { ru: "Сплошной", en: "Solid", es: "Sólido", de: "Einfarbig", fr: "Uni", pl: "Jednolity" },
  bgAmbient: { ru: "Свечение", en: "Ambient", es: "Ambiental", de: "Ambiente", fr: "Ambiance", pl: "Poświata" },
  bgAurora: { ru: "Переливание", en: "Aurora", es: "Aurora", de: "Aurora", fr: "Aurore", pl: "Zorza" },
  bgPulse: { ru: "Пульс", en: "Pulse", es: "Pulso", de: "Puls", fr: "Pouls", pl: "Puls" },
  bgGrid: { ru: "Сетка", en: "Grid", es: "Rejilla", de: "Raster", fr: "Grille", pl: "Siatka" },
  bgOrbs: { ru: "Сферы", en: "Orbs", es: "Orbes", de: "Kugeln", fr: "Orbes", pl: "Kule" },

  // Размер шрифта
  fsSm: { ru: "Мелкий", en: "Small", es: "Pequeño", de: "Klein", fr: "Petit", pl: "Mały" },
  fsMd: { ru: "Обычный", en: "Normal", es: "Normal", de: "Normal", fr: "Normal", pl: "Normalny" },
  fsLg: { ru: "Крупный", en: "Large", es: "Grande", de: "Groß", fr: "Grand", pl: "Duży" },

  // Акценты
  accentOrange: { ru: "Оранжевый", en: "Orange", es: "Naranja", de: "Orange", fr: "Orange", pl: "Pomarańczowy" },
  accentAmber: { ru: "Янтарный", en: "Amber", es: "Ámbar", de: "Bernstein", fr: "Ambre", pl: "Bursztynowy" },
  accentBlue: { ru: "Синий", en: "Blue", es: "Azul", de: "Blau", fr: "Bleu", pl: "Niebieski" },
  accentTeal: { ru: "Бирюзовый", en: "Teal", es: "Turquesa", de: "Türkis", fr: "Sarcelle", pl: "Turkusowy" },
  accentGreen: { ru: "Зелёный", en: "Green", es: "Verde", de: "Grün", fr: "Vert", pl: "Zielony" },
  accentPink: { ru: "Розовый", en: "Pink", es: "Rosa", de: "Pink", fr: "Rose", pl: "Różowy" },
  accentViolet: { ru: "Фиолетовый", en: "Violet", es: "Violeta", de: "Violett", fr: "Violet", pl: "Fioletowy" },

  // --- Todo / умные представления ---
  today: { ru: "Сегодня", en: "Today", es: "Hoy", de: "Heute", fr: "Aujourd'hui", pl: "Dzisiaj" },
  overdue: { ru: "Просрочено", en: "Overdue", es: "Vencido", de: "Überfällig", fr: "En retard", pl: "Zaległe" },
  thisWeek: { ru: "Эта неделя", en: "This week", es: "Esta semana", de: "Diese Woche", fr: "Cette semaine", pl: "Ten tydzień" },
  noDate: { ru: "Без даты", en: "No date", es: "Sin fecha", de: "Ohne Datum", fr: "Sans date", pl: "Bez daty" },
  completed: { ru: "Выполнено", en: "Completed", es: "Completado", de: "Erledigt", fr: "Terminé", pl: "Ukończone" },
  unknownBoard: { ru: "Неизвестная доска", en: "Unknown board", es: "Tablero desconocido", de: "Unbekanntes Board", fr: "Tableau inconnu", pl: "Nieznana tablica" },
  emptyGood: { ru: "Здесь пусто — отлично!", en: "Nothing here — great!", es: "Nada aquí — ¡genial!", de: "Nichts hier — super!", fr: "Rien ici — parfait !", pl: "Pusto — świetnie!" },

  // --- Архив ---
  archiveEmpty: { ru: "Архив пуст", en: "Archive is empty", es: "El archivo está vacío", de: "Archiv ist leer", fr: "Les archives sont vides", pl: "Archiwum jest puste" },
  archivedSince: { ru: "В архиве с", en: "Archived since", es: "Archivado desde", de: "Archiviert seit", fr: "Archivé depuis", pl: "W archiwum od" },
  restore: { ru: "Восстановить", en: "Restore", es: "Restaurar", de: "Wiederherstellen", fr: "Restaurer", pl: "Przywróć" },

  // --- Статистика ---
  totalTasks: { ru: "Всего задач", en: "Total tasks", es: "Tareas totales", de: "Aufgaben gesamt", fr: "Tâches totales", pl: "Wszystkie zadania" },
  progress: { ru: "Прогресс", en: "Progress", es: "Progreso", de: "Fortschritt", fr: "Progression", pl: "Postęp" },
  completed14d: { ru: "Выполнено за 14 дней", en: "Completed in 14 days", es: "Completado en 14 días", de: "In 14 Tagen erledigt", fr: "Terminé en 14 jours", pl: "Ukończone w 14 dni" },
  dateLabel: { ru: "Дата", en: "Date", es: "Fecha", de: "Datum", fr: "Date", pl: "Data" },
  openByPriority: { ru: "Открытые по приоритету", en: "Open by priority", es: "Abiertas por prioridad", de: "Offen nach Priorität", fr: "Ouvertes par priorité", pl: "Otwarte wg priorytetu" },
  noOpenTasks: { ru: "Нет открытых задач", en: "No open tasks", es: "Sin tareas abiertas", de: "Keine offenen Aufgaben", fr: "Aucune tâche ouverte", pl: "Brak otwartych zadań" },
  progressByBoard: { ru: "Прогресс по доскам", en: "Progress by board", es: "Progreso por tablero", de: "Fortschritt nach Board", fr: "Progression par tableau", pl: "Postęp wg tablic" },
  noBoards: { ru: "Нет досок", en: "No boards", es: "Sin tableros", de: "Keine Boards", fr: "Aucun tableau", pl: "Brak tablic" },
  boardProgress: { ru: "Прогресс доски", en: "Board progress", es: "Progreso del tablero", de: "Board-Fortschritt", fr: "Progression du tableau", pl: "Postęp tablicy" },
  dataAsOf: { ru: "Данные на", en: "Data as of", es: "Datos al", de: "Daten vom", fr: "Données au", pl: "Dane na" },

  // --- Авторизация ---
  signInToAccount: { ru: "Войдите в свой аккаунт", en: "Sign in to your account", es: "Inicia sesión en tu cuenta", de: "Bei deinem Konto anmelden", fr: "Connectez-vous à votre compte", pl: "Zaloguj się do swojego konta" },
  createAccount: { ru: "Создайте аккаунт", en: "Create an account", es: "Crea una cuenta", de: "Konto erstellen", fr: "Créer un compte", pl: "Utwórz konto" },
  confirmSentPrefix: { ru: "Письмо с подтверждением отправлено на", en: "A confirmation email was sent to", es: "Se envió un correo de confirmación a", de: "Eine Bestätigungs-E-Mail wurde gesendet an", fr: "Un e-mail de confirmation a été envoyé à", pl: "Wysłano e-mail potwierdzający na" },
  confirmSentSuffix: { ru: ". Проверьте почту.", en: ". Check your inbox.", es: ". Revisa tu bandeja de entrada.", de: ". Überprüfe deinen Posteingang.", fr: ". Vérifiez votre boîte de réception.", pl: ". Sprawdź swoją skrzynkę." },
  nameLabel: { ru: "Имя", en: "Name", es: "Nombre", de: "Name", fr: "Nom", pl: "Imię" },
  namePlaceholder: { ru: "Иван Иванов", en: "John Doe", es: "Juan Pérez", de: "Max Mustermann", fr: "Jean Dupont", pl: "Jan Kowalski" },
  passwordLabel: { ru: "Пароль", en: "Password", es: "Contraseña", de: "Passwort", fr: "Mot de passe", pl: "Hasło" },
  showPassword: { ru: "Показать пароль", en: "Show password", es: "Mostrar contraseña", de: "Passwort anzeigen", fr: "Afficher le mot de passe", pl: "Pokaż hasło" },
  hidePassword: { ru: "Скрыть пароль", en: "Hide password", es: "Ocultar contraseña", de: "Passwort verbergen", fr: "Masquer le mot de passe", pl: "Ukryj hasło" },
  signIn: { ru: "Войти", en: "Sign in", es: "Iniciar sesión", de: "Anmelden", fr: "Se connecter", pl: "Zaloguj się" },
  signInWithGithub: { ru: "Войти через GitHub", en: "Sign in with GitHub", es: "Iniciar sesión con GitHub", de: "Mit GitHub anmelden", fr: "Se connecter avec GitHub", pl: "Zaloguj się przez GitHub" },
  dividerOr: { ru: "или", en: "or", es: "o", de: "oder", fr: "ou", pl: "lub" },
  signInAnonymously: { ru: "Войти как Гость (Анонимно)", en: "Sign in Anonymously", es: "Iniciar sesión de forma anónima", de: "Anonym anmelden", fr: "Se connecter anonymement", pl: "Zaloguj się anonimowo" },
  signUp: { ru: "Зарегистрироваться", en: "Sign up", es: "Registrarse", de: "Registrieren", fr: "S'inscrire", pl: "Zarejestruj się" },
  noAccountYet: { ru: "Ещё нет аккаунта?", en: "Don't have an account yet?", es: "¿Aún no tienes cuenta?", de: "Noch kein Konto?", fr: "Pas encore de compte ?", pl: "Nie masz jeszcze konta?" },
  haveAccount: { ru: "Уже есть аккаунт?", en: "Already have an account?", es: "¿Ya tienes cuenta?", de: "Hast du bereits ein Konto?", fr: "Vous avez déjà un compte ?", pl: "Masz już konto?" },
  cloudSyncNote: { ru: "Данные хранятся в облаке и синхронизируются между устройствами", en: "Your data is stored in the cloud and synced across devices", es: "Tus datos se guardan en la nube y se sincronizan entre dispositivos", de: "Deine Daten werden in der Cloud gespeichert und geräteübergreifend synchronisiert", fr: "Vos données sont stockées dans le cloud et synchronisées entre les appareils", pl: "Twoje dane są przechowywane w chmurze i synchronizowane między urządzeniami" },
  errInvalidCreds: { ru: "Неверный email или пароль", en: "Invalid email or password", es: "Email o contraseña incorrectos", de: "Ungültige E-Mail oder Passwort", fr: "E-mail ou mot de passe invalide", pl: "Nieprawidłowy e-mail lub hasło" },
  errEmailNotConfirmed: { ru: "Email не подтверждён — проверьте почту", en: "Email not confirmed — check your inbox", es: "Email no confirmado — revisa tu bandeja", de: "E-Mail nicht bestätigt — prüfe deinen Posteingang", fr: "E-mail non confirmé — vérifiez votre boîte", pl: "E-mail niepotwierdzony — sprawdź skrzynkę" },
  errUserExists: { ru: "Этот email уже зарегистрирован", en: "This email is already registered", es: "Este email ya está registrado", de: "Diese E-Mail ist bereits registriert", fr: "Cet e-mail est déjà enregistré", pl: "Ten e-mail jest już zarejestrowany" },
  errPasswordShort: { ru: "Пароль должен быть не менее 6 символов", en: "Password must be at least 6 characters", es: "La contraseña debe tener al menos 6 caracteres", de: "Das Passwort muss mindestens 6 Zeichen haben", fr: "Le mot de passe doit comporter au moins 6 caractères", pl: "Hasło musi mieć co najmniej 6 znaków" },
  errRateLimit: { ru: "Слишком много попыток. Подождите немного", en: "Too many attempts. Please wait a moment", es: "Demasiados intentos. Espera un momento", de: "Zu viele Versuche. Bitte warte einen Moment", fr: "Trop de tentatives. Veuillez patienter", pl: "Zbyt wiele prób. Poczekaj chwilę" },

  // --- Календарь ---
  day: { ru: "День", en: "Day", es: "Día", de: "Tag", fr: "Jour", pl: "Dzień" },
  week: { ru: "Неделя", en: "Week", es: "Semana", de: "Woche", fr: "Semaine", pl: "Tydzień" },
  month: { ru: "Месяц", en: "Month", es: "Mes", de: "Monat", fr: "Mois", pl: "Miesiąc" },
  year: { ru: "Год", en: "Year", es: "Año", de: "Jahr", fr: "Année", pl: "Rok" },
  prev: { ru: "Назад", en: "Previous", es: "Anterior", de: "Zurück", fr: "Précédent", pl: "Wstecz" },
  next: { ru: "Вперёд", en: "Next", es: "Siguiente", de: "Weiter", fr: "Suivant", pl: "Dalej" },
  calSync: { ru: "Синхронизация календарей", en: "Calendar sync", es: "Sincronización de calendarios", de: "Kalender-Synchronisierung", fr: "Synchronisation des calendriers", pl: "Synchronizacja kalendarzy" },
  sync: { ru: "Синхронизация", en: "Sync", es: "Sincronizar", de: "Synchronisieren", fr: "Synchroniser", pl: "Synchronizuj" },
  syncAction: { ru: "Синхронизировать", en: "Synchronize", es: "Sincronizar", de: "Synchronisieren", fr: "Synchroniser", pl: "Synchronizuj" },
  connectGoogle: { ru: "Подключить Google Календарь", en: "Connect Google Calendar", es: "Conectar Google Calendar", de: "Google Kalender verbinden", fr: "Connecter Google Agenda", pl: "Połącz Kalendarz Google" },
  googleCalendar: { ru: "Google Календарь", en: "Google Calendar", es: "Google Calendar", de: "Google Kalender", fr: "Google Agenda", pl: "Kalendarz Google" },
  allDay: { ru: "Весь день", en: "All day", es: "Todo el día", de: "Ganztägig", fr: "Toute la journée", pl: "Cały dzień" },
  noTimedTasks: { ru: "Нет задач с указанным временем на этот день", en: "No timed tasks for this day", es: "No hay tareas con hora para este día", de: "Keine terminierten Aufgaben für diesen Tag", fr: "Aucune tâche horaire pour ce jour", pl: "Brak zadań z godziną na ten dzień" },
  eventsShort: { ru: "соб.", en: "ev.", es: "ev.", de: " Term.", fr: "évén.", pl: "wyd." },
  moreShort: { ru: "ещё", en: "more", es: "más", de: "mehr", fr: "de plus", pl: "więcej" },
  leadTime: { ru: "Время выполнения", en: "Lead Time", es: "Tiempo de entrega", de: "Durchlaufzeit", fr: "Délai d'exécution", pl: "Czas realizacji" },
  completedAndLeadTime: { ru: "Выполнено и время выполнения (Lead Time)", en: "Completed & Lead Time", es: "Completado y tiempo de entrega", de: "Erledigt & Durchlaufzeit", fr: "Terminé & Délai d'exécution", pl: "Ukończone i czas realizacji" },
  avgLeadTime: { ru: "Ср. время", en: "Avg Lead Time", es: "T. entrega prom.", de: "Ø Durchlaufzeit", fr: "Délai moyen", pl: "Śr. czas real." },
  openDay: { ru: "Открыть день", en: "Open day", es: "Abrir día", de: "Tag öffnen", fr: "Ouvrir le jour", pl: "Otwórz dzień" },
  pickMonthYear: { ru: "Выбрать месяц и год", en: "Pick month and year", es: "Elegir mes y año", de: "Monat und Jahr wählen", fr: "Choisir le mois et l'année", pl: "Wybierz miesiąc i rok" },
  prevYear: { ru: "Предыдущий год", en: "Previous year", es: "Año anterior", de: "Voriges Jahr", fr: "Année précédente", pl: "Poprzedni rok" },
  nextYear: { ru: "Следующий год", en: "Next year", es: "Año siguiente", de: "Nächstes Jahr", fr: "Année suivante", pl: "Następny rok" },

  // --- Диалог дня ---
  eventsSection: { ru: "События", en: "Events", es: "Eventos", de: "Ereignisse", fr: "Événements", pl: "Wydarzenia" },
  tasksSection: { ru: "Задачи", en: "Tasks", es: "Tareas", de: "Aufgaben", fr: "Tâches", pl: "Zadania" },
  noTasksDay: { ru: "Нет задач на этот день", en: "No tasks for this day", es: "No hay tareas para este día", de: "Keine Aufgaben für diesen Tag", fr: "Aucune tâche pour ce jour", pl: "Brak zadań na ten dzień" },
  markIncomplete: { ru: "Отметить невыполненной", en: "Mark incomplete", es: "Marcar como no completada", de: "Als unerledigt markieren", fr: "Marquer comme non terminée", pl: "Oznacz jako niewykonane" },
  add: { ru: "Добавить", en: "Add", es: "Añadir", de: "Hinzufügen", fr: "Ajouter", pl: "Dodaj" },
  cancel: { ru: "Отмена", en: "Cancel", es: "Cancelar", de: "Abbrechen", fr: "Annuler", pl: "Anuluj" },

  // --- Диалог синхронизации ---
  syncDesc: { ru: "Подключите внешние календари или экспортируйте задачи.", en: "Connect external calendars or export your tasks.", es: "Conecta calendarios externos o exporta tus tareas.", de: "Verbinde externe Kalender oder exportiere deine Aufgaben.", fr: "Connectez des agendas externes ou exportez vos tâches.", pl: "Podłącz zewnętrzne kalendarze lub wyeksportuj zadania." },
  connected: { ru: "Подключённые", en: "Connected", es: "Conectados", de: "Verbunden", fr: "Connectés", pl: "Połączone" },
  syncedAt: { ru: "Синх.", en: "Synced", es: "Sincr.", de: "Sync.", fr: "Synchr.", pl: "Synch." },
  notSynced: { ru: "Не синхронизирован", en: "Not synced", es: "No sincronizado", de: "Nicht synchronisiert", fr: "Non synchronisé", pl: "Niezsynchronizowany" },
  removeCalendar: { ru: "Удалить календарь", en: "Remove calendar", es: "Eliminar calendario", de: "Kalender entfernen", fr: "Supprimer l'agenda", pl: "Usuń kalendarz" },
  googleHint: { ru: "Создайте OAuth Client ID (тип «Web application») в Google Cloud Console и добавьте адрес приложения в Authorized JavaScript origins.", en: "Create an OAuth Client ID (type \"Web application\") in the Google Cloud Console and add your app's URL to Authorized JavaScript origins.", es: "Crea un OAuth Client ID (tipo «Web application») en Google Cloud Console y añade la URL de la app a los orígenes de JavaScript autorizados.", de: "Erstelle eine OAuth-Client-ID (Typ „Web application“) in der Google Cloud Console und füge die App-URL zu den autorisierten JavaScript-Quellen hinzu.", fr: "Créez un ID client OAuth (type « Web application ») dans la Google Cloud Console et ajoutez l'URL de l'app aux origines JavaScript autorisées.", pl: "Utwórz OAuth Client ID (typ „Web application”) w Google Cloud Console i dodaj adres aplikacji do autoryzowanych źródeł JavaScript." },
  icsSubscription: { ru: "Подписка по URL (.ics)", en: "URL subscription (.ics)", es: "Suscripción por URL (.ics)", de: "URL-Abonnement (.ics)", fr: "Abonnement par URL (.ics)", pl: "Subskrypcja URL (.ics)" },
  icsSubscriptionName: { ru: "Подписка ICS", en: "ICS subscription", es: "Suscripción ICS", de: "ICS-Abonnement", fr: "Abonnement ICS", pl: "Subskrypcja ICS" },
  importIcs: { ru: "Импорт .ics", en: "Import .ics", es: "Importar .ics", de: ".ics importieren", fr: "Importer .ics", pl: "Importuj .ics" },
  exportTasks: { ru: "Экспорт задач", en: "Export tasks", es: "Exportar tareas", de: "Aufgaben exportieren", fr: "Exporter les tâches", pl: "Eksportuj zadania" },
  unknownError: { ru: "Неизвестная ошибка", en: "Unknown error", es: "Error desconocido", de: "Unbekannter Fehler", fr: "Erreur inconnue", pl: "Nieznany błąd" },
  eventsImported: { ru: "Импортировано событий:", en: "Events imported:", es: "Eventos importados:", de: "Importierte Ereignisse:", fr: "Événements importés :", pl: "Zaimportowane wydarzenia:" },
  eventsUpdated: { ru: "Обновлено событий:", en: "Events updated:", es: "Eventos actualizados:", de: "Aktualisierte Ereignisse:", fr: "Événements mis à jour :", pl: "Zaktualizowane wydarzenia:" },
  connectedImported: { ru: "Подключено. Импортировано событий:", en: "Connected. Events imported:", es: "Conectado. Eventos importados:", de: "Verbunden. Importierte Ereignisse:", fr: "Connecté. Événements importés :", pl: "Połączono. Zaimportowane wydarzenia:" },

  // --- Доска / колонки ---
  noBoardsHint: { ru: "Нет досок. Создайте первую доску в боковой панели.", en: "No boards. Create your first board in the sidebar.", es: "Sin tableros. Crea tu primer tablero en la barra lateral.", de: "Keine Boards. Erstelle dein erstes Board in der Seitenleiste.", fr: "Aucun tableau. Créez votre premier tableau dans la barre latérale.", pl: "Brak tablic. Utwórz pierwszą tablicę na pasku bocznym." },
  tasksCount: { ru: "задач", en: "tasks", es: "tareas", de: "Aufgaben", fr: "tâches", pl: "zadań" },
  renameHint: { ru: "Долгое нажатие или двойной клик — переименовать", en: "Long-press or double-click to rename", es: "Mantén pulsado o doble clic para renombrar", de: "Lange drücken oder Doppelklick zum Umbenennen", fr: "Appui long ou double-clic pour renommer", pl: "Przytrzymaj lub kliknij dwukrotnie, aby zmienić nazwę" },
  addColumn: { ru: "Добавить колонку", en: "Add column", es: "Añadir columna", de: "Spalte hinzufügen", fr: "Ajouter une colonne", pl: "Dodaj kolumnę" },
  columnNamePlaceholder: { ru: "Название колонки…", en: "Column name…", es: "Nombre de la columna…", de: "Spaltenname…", fr: "Nom de la colonne…", pl: "Nazwa kolumny…" },
  dragColumn: { ru: "Перетащить колонку", en: "Drag column", es: "Arrastrar columna", de: "Spalte ziehen", fr: "Déplacer la colonne", pl: "Przeciągnij kolumnę" },
  columnMenu: { ru: "Меню колонки", en: "Column menu", es: "Menú de columna", de: "Spaltenmenü", fr: "Menu de colonne", pl: "Menu kolumny" },
  deleteColumn: { ru: "Удалить колонку", en: "Delete column", es: "Eliminar columna", de: "Spalte löschen", fr: "Supprimer la colonne", pl: "Usuń kolumnę" },
  addTask: { ru: "Добавить задачу", en: "Add task", es: "Añadir tarea", de: "Aufgabe hinzufügen", fr: "Ajouter une tâche", pl: "Dodaj zadanie" },
  taskTitlePlaceholder: { ru: "Название задачи…", en: "Task title…", es: "Título de la tarea…", de: "Aufgabentitel…", fr: "Titre de la tâche…", pl: "Tytuł zadania…" },
  recurringTask: { ru: "Повторяющаяся задача", en: "Recurring task", es: "Tarea recurrente", de: "Wiederkehrende Aufgabe", fr: "Tâche récurrente", pl: "Zadanie cykliczne" },
  wipLimit: { ru: "Лимит WIP", en: "WIP Limit", es: "Límite WIP", de: "WIP-Limit", fr: "Limite WIP", pl: "Limit WIP" },
  wipLimitExceeded: { ru: "Лимит WIP превышен!", en: "WIP Limit exceeded!", es: "¡Límite WIP superado!", de: "WIP-Limit überschritten!", fr: "Limite WIP dépassée !", pl: "Limit WIP przekroczony!" },
  blockedBy: { ru: "Заблокировано:", en: "Blocked by:", es: "Bloqueado por:", de: "Blockiert durch:", fr: "Bloqué par :", pl: "Zablokowane przez:" },
  taskDependencyBlocked: { ru: "Невозможно завершить задачу: сначала выполните блокирующие задачи.", en: "Cannot complete task: complete blocker tasks first.", es: "No se puede completar la tarea: completa primero las tareas bloqueadoras.", de: "Aufgabe kann nicht beendet werden: Beende zuerst blockierende Aufgaben.", fr: "Impossible de terminer la tâche : terminez d'abord les tâches bloquantes.", pl: "Nie można ukończyć zadania: najpierw ukończ zadania blokujące." },
  wipLimitBlockedMsg: { ru: "Колонка достигла лимита WIP.", en: "Column has reached its WIP limit.", es: "La columna ha alcanzado su límite WIP.", de: "Die Spalte hat ihr WIP-Limit erreicht.", fr: "La colonne a atteint sa limite WIP.", pl: "Kolumna osiągnęła swój limit WIP." },

  // --- Диалог задачи ---
  editTask: { ru: "Редактирование задачи", en: "Edit task", es: "Editar tarea", de: "Aufgabe bearbeiten", fr: "Modifier la tâche", pl: "Edytuj zadanie" },
  taskTitle: { ru: "Название задачи", en: "Task title", es: "Título de la tarea", de: "Aufgabentitel", fr: "Titre de la tâche", pl: "Tytuł zadania" },
  priority: { ru: "Приоритет", en: "Priority", es: "Prioridad", de: "Priorität", fr: "Priorité", pl: "Priorytet" },
  deadline: { ru: "Дедлайн", en: "Deadline", es: "Fecha límite", de: "Frist", fr: "Échéance", pl: "Termin" },
  datePlaceholder: { ru: "дд.мм.гггг", en: "dd.mm.yyyy", es: "dd.mm.aaaa", de: "tt.mm.jjjj", fr: "jj.mm.aaaa", pl: "dd.mm.rrrr" },
  recurrence: { ru: "Повторение", en: "Recurrence", es: "Repetición", de: "Wiederholung", fr: "Récurrence", pl: "Powtarzanie" },
  description: { ru: "Описание", en: "Description", es: "Descripción", de: "Beschreibung", fr: "Description", pl: "Opis" },
  subtasks: { ru: "Подзадачи", en: "Subtasks", es: "Subtareas", de: "Teilaufgaben", fr: "Sous-tâches", pl: "Podzadania" },
  addSubtask: { ru: "Добавить подзадачу…", en: "Add subtask…", es: "Añadir subtarea…", de: "Teilaufgabe hinzufügen…", fr: "Ajouter une sous-tâche…", pl: "Dodaj podzadanie…" },
  stopFocus: { ru: "Остановить фокус", en: "Stop focus", es: "Detener enfoque", de: "Fokus stoppen", fr: "Arrêter le focus", pl: "Zatrzymaj skupienie" },
  focus25: { ru: "Фокус 25 мин", en: "Focus 25 min", es: "Enfoque 25 min", de: "Fokus 25 Min", fr: "Focus 25 min", pl: "Skupienie 25 min" },
  focused: { ru: "В фокусе:", en: "Focused:", es: "Enfocado:", de: "Fokussiert:", fr: "Concentré :", pl: "Skupienie:" },
  taskReopened: { ru: "Задача снова открыта", en: "Task reopened", es: "Tarea reabierta", de: "Aufgabe wieder geöffnet", fr: "Tâche rouverte", pl: "Zadanie ponownie otwarte" },
  taskCompleted: { ru: "Задача выполнена", en: "Task completed", es: "Tarea completada", de: "Aufgabe erledigt", fr: "Tâche terminée", pl: "Zadanie ukończone" },
  markDone: { ru: "Отметить выполненной", en: "Mark as done", es: "Marcar como hecha", de: "Als erledigt markieren", fr: "Marquer comme terminée", pl: "Oznacz jako zrobione" },
  taskDeletedSuffix: { ru: "удалена", en: "deleted", es: "eliminada", de: "gelöscht", fr: "supprimée", pl: "usunięte" },
  taskArchivedSuffix: { ru: "в архиве", en: "archived", es: "archivada", de: "archiviert", fr: "archivée", pl: "zarchiwizowane" },
  delete: { ru: "Удалить", en: "Delete", es: "Eliminar", de: "Löschen", fr: "Supprimer", pl: "Usuń" },
  labels: { ru: "Метки", en: "Labels", es: "Etiquetas", de: "Labels", fr: "Étiquettes", pl: "Etykiety" },
  removeLabel: { ru: "Убрать метку", en: "Remove label", es: "Quitar etiqueta", de: "Label entfernen", fr: "Retirer l'étiquette", pl: "Usuń etykietę" },
  label: { ru: "Метка", en: "Label", es: "Etiqueta", de: "Label", fr: "Étiquette", pl: "Etykieta" },
  newLabel: { ru: "Новая метка…", en: "New label…", es: "Nueva etiqueta…", de: "Neues Label…", fr: "Nouvelle étiquette…", pl: "Nowa etykieta…" },
  aiGenerate: { ru: "Сгенерировать ИИ", en: "AI Generate", es: "Generar con IA", de: "KI-Generieren", fr: "Générer avec l'IA", pl: "Generuj przez AI" },
  generating: { ru: "Генерация...", en: "Generating...", es: "Generando...", de: "Generieren...", fr: "Génération...", pl: "Generowanie..." },

  // --- Фильтры доски ---
  all: { ru: "Все", en: "All", es: "Todas", de: "Alle", fr: "Toutes", pl: "Wszystkie" },
  overduePlural: { ru: "Просроченные", en: "Overdue", es: "Vencidas", de: "Überfällig", fr: "En retard", pl: "Zaległe" },
  noDeadline: { ru: "Без дедлайна", en: "No deadline", es: "Sin fecha límite", de: "Ohne Frist", fr: "Sans échéance", pl: "Bez terminu" },
  filters: { ru: "Фильтры", en: "Filters", es: "Filtros", de: "Filter", fr: "Filtres", pl: "Filtry" },
  hideCompleted: { ru: "Скрыть выполненные", en: "Hide completed", es: "Ocultar completadas", de: "Erledigte ausblenden", fr: "Masquer les terminées", pl: "Ukryj ukończone" },
  resetFilters: { ru: "Сбросить", en: "Reset", es: "Restablecer", de: "Zurücksetzen", fr: "Réinitialiser", pl: "Zresetuj" },
  searchTasks: { ru: "Поиск задач...", en: "Search tasks...", es: "Buscar tareas...", de: "Aufgaben suchen...", fr: "Rechercher...", pl: "Szukaj zadań..." },

  // --- Подзадачи ---
  dragSubtask: { ru: "Перетащить подзадачу", en: "Drag subtask", es: "Arrastrar subtarea", de: "Teilaufgabe ziehen", fr: "Déplacer la sous-tâche", pl: "Przeciągnij podzadanie" },
  subtaskDeadline: { ru: "Дедлайн подзадачи", en: "Subtask deadline", es: "Fecha límite de subtarea", de: "Frist der Teilaufgabe", fr: "Échéance de la sous-tâche", pl: "Termin podzadania" },
  dueShort: { ru: "Срок", en: "Due", es: "Plazo", de: "Fällig", fr: "Échéance", pl: "Termin" },
  removeDue: { ru: "Убрать срок", en: "Remove due date", es: "Quitar fecha", de: "Frist entfernen", fr: "Retirer l'échéance", pl: "Usuń termin" },
  promoteToTask: { ru: "Превратить в задачу", en: "Promote to task", es: "Convertir en tarea", de: "In Aufgabe umwandeln", fr: "Convertir en tâche", pl: "Zmień w zadanie" },
  deleteSubtask: { ru: "Удалить подзадачу", en: "Delete subtask", es: "Eliminar subtarea", de: "Teilaufgabe löschen", fr: "Supprimer la sous-tâche", pl: "Usuń podzadanie" },

  // --- Markdown-описание ---
  mdPlaceholder: { ru: "Добавьте детали задачи… (поддерживается Markdown: **жирный**, списки, `код`, ссылки)", en: "Add task details… (Markdown supported: **bold**, lists, `code`, links)", es: "Añade detalles… (Markdown: **negrita**, listas, `código`, enlaces)", de: "Details hinzufügen… (Markdown: **fett**, Listen, `Code`, Links)", fr: "Ajoutez des détails… (Markdown : **gras**, listes, `code`, liens)", pl: "Dodaj szczegóły… (Markdown: **pogrubienie**, listy, `kod`, linki)" },
  mdHint: { ru: "Markdown: **жирный**, *курсив*, `код`, - списки, [ссылки](url)", en: "Markdown: **bold**, *italic*, `code`, - lists, [links](url)", es: "Markdown: **negrita**, *cursiva*, `código`, - listas, [enlaces](url)", de: "Markdown: **fett**, *kursiv*, `Code`, - Listen, [Links](url)", fr: "Markdown : **gras**, *italique*, `code`, - listes, [liens](url)", pl: "Markdown: **pogrubienie**, *kursywa*, `kod`, - listy, [linki](url)" },
  mdEmpty: { ru: "Добавьте детали задачи… (Markdown)", en: "Add task details… (Markdown)", es: "Añade detalles de la tarea… (Markdown)", de: "Aufgabendetails hinzufügen… (Markdown)", fr: "Ajoutez des détails… (Markdown)", pl: "Dodaj szczegóły zadania… (Markdown)" },
  editDescription: { ru: "Редактировать описание", en: "Edit description", es: "Editar descripción", de: "Beschreibung bearbeiten", fr: "Modifier la description", pl: "Edytuj opis" },

  // --- Pomodoro ---
  pomodoroTimer: { ru: "Pomodoro таймер", en: "Pomodoro timer", es: "Temporizador Pomodoro", de: "Pomodoro-Timer", fr: "Minuteur Pomodoro", pl: "Minutnik Pomodoro" },
  focus: { ru: "Фокус", en: "Focus", es: "Enfoque", de: "Fokus", fr: "Focus", pl: "Skupienie" },
  break: { ru: "Перерыв", en: "Break", es: "Descanso", de: "Pause", fr: "Pause", pl: "Przerwa" },
  pause: { ru: "Пауза", en: "Pause", es: "Pausa", de: "Pause", fr: "Pause", pl: "Pauza" },
  resume: { ru: "Продолжить", en: "Resume", es: "Reanudar", de: "Fortsetzen", fr: "Reprendre", pl: "Wznów" },
  skipPhase: { ru: "Пропустить фазу", en: "Skip phase", es: "Saltar fase", de: "Phase überspringen", fr: "Passer la phase", pl: "Pomiń fazę" },
  stopTimer: { ru: "Остановить таймер", en: "Stop timer", es: "Detener temporizador", de: "Timer stoppen", fr: "Arrêter le minuteur", pl: "Zatrzymaj minutnik" },
  stop: { ru: "Остановить", en: "Stop", es: "Detener", de: "Stopp", fr: "Arrêter", pl: "Zatrzymaj" },

  // --- Командная палитра ---
  cmdBoards: { ru: "Перейти: Доски", en: "Go to boards", es: "Ir a tableros", de: "Zu Boards", fr: "Aller aux tableaux", pl: "Przejdź do tablic" },
  cmdCalendar: { ru: "Перейти: Календарь", en: "Go to calendar", es: "Ir al calendario", de: "Zum Kalender", fr: "Aller au calendrier", pl: "Przejdź do kalendarza" },
  cmdStats: { ru: "Перейти: Статистика", en: "Go to statistics", es: "Ir a estadísticas", de: "Zu Statistiken", fr: "Aller aux statistiques", pl: "Przejdź do statystyk" },
  cmdArchive: { ru: "Перейти: Архив", en: "Go to archive", es: "Ir al archivo", de: "Zum Archiv", fr: "Aller aux archives", pl: "Przejdź do archiwum" },
  cmdTodo: { ru: "Перейти: Todo", en: "Go to Todo", es: "Ir a Todo", de: "Zu Todo", fr: "Aller à Todo", pl: "Przejdź do Todo" },
  cmdOverdue: { ru: "Просроченные задачи", en: "Overdue tasks", es: "Tareas vencidas", de: "Überfällige Aufgaben", fr: "Tâches en retard", pl: "Zaległe zadania" },
  cmdSettings: { ru: "Перейти: Настройки", en: "Go to settings", es: "Ir a ajustes", de: "Zu Einstellungen", fr: "Aller aux paramètres", pl: "Przejdź do ustawień" },
  cmdOpenBoard: { ru: "Открыть доску:", en: "Open board:", es: "Abrir tablero:", de: "Board öffnen:", fr: "Ouvrir le tableau :", pl: "Otwórz tablicę:" },
  commandPalette: { ru: "Командная палитра", en: "Command palette", es: "Paleta de comandos", de: "Befehlspalette", fr: "Palette de commandes", pl: "Paleta poleceń" },
  searchPlaceholder: { ru: "Поиск задач, команды…", en: "Search tasks, commands…", es: "Buscar tareas, comandos…", de: "Aufgaben, Befehle suchen…", fr: "Rechercher tâches, commandes…", pl: "Szukaj zadań, poleceń…" },
  quickActions: { ru: "Быстрые действия", en: "Quick actions", es: "Acciones rápidas", de: "Schnellaktionen", fr: "Actions rapides", pl: "Szybkie akcje" },
  createTask: { ru: "Создать задачу", en: "Create task", es: "Crear tarea", de: "Aufgabe erstellen", fr: "Créer une tâche", pl: "Utwórz zadanie" },
  navHint: { ru: "навигация", en: "navigate", es: "navegar", de: "navigieren", fr: "naviguer", pl: "nawigacja" },
  selectHint: { ru: "выбрать", en: "select", es: "seleccionar", de: "auswählen", fr: "sélectionner", pl: "wybierz" },
  closeHint: { ru: "закрыть", en: "close", es: "cerrar", de: "schließen", fr: "fermer", pl: "zamknij" },

  // --- Быстрая задача ---
  quickTask: { ru: "Быстрая задача", en: "Quick task", es: "Tarea rápida", de: "Schnelle Aufgabe", fr: "Tâche rapide", pl: "Szybkie zadanie" },
  whatToDo: { ru: "Что нужно сделать?", en: "What needs to be done?", es: "¿Qué hay que hacer?", de: "Was ist zu tun?", fr: "Que faut-il faire ?", pl: "Co trzeba zrobić?" },
  board: { ru: "Доска", en: "Board", es: "Tablero", de: "Board", fr: "Tableau", pl: "Tablica" },

  // --- Выбор даты ---
  prevMonth: { ru: "Предыдущий месяц", en: "Previous month", es: "Mes anterior", de: "Voriger Monat", fr: "Mois précédent", pl: "Poprzedni miesiąc" },
  nextMonth: { ru: "Следующий месяц", en: "Next month", es: "Mes siguiente", de: "Nächster Monat", fr: "Mois suivant", pl: "Następny miesiąc" },
  time: { ru: "Время", en: "Time", es: "Hora", de: "Zeit", fr: "Heure", pl: "Czas" },
  timeFrom: { ru: "с", en: "from", es: "de", de: "von", fr: "de", pl: "od" },
  timeTo: { ru: "до", en: "to", es: "a", de: "bis", fr: "à", pl: "do" },
  startTime: { ru: "Время начала", en: "Start time", es: "Hora de inicio", de: "Startzeit", fr: "Heure de début", pl: "Czas rozpoczęcia" },
  endTime: { ru: "Время окончания", en: "End time", es: "Hora de fin", de: "Endzeit", fr: "Heure de fin", pl: "Czas zakończenia" },
  pickDate: { ru: "Выберите дату", en: "Pick a date", es: "Elige una fecha", de: "Datum wählen", fr: "Choisir une date", pl: "Wybierz datę" },
  clear: { ru: "Очистить", en: "Clear", es: "Borrar", de: "Löschen", fr: "Effacer", pl: "Wyczyść" },
  addTime: { ru: "Добавить время", en: "Add time", es: "Añadir hora", de: "Zeit hinzufügen", fr: "Ajouter l'heure", pl: "Dodaj godzinę" },
  removeTime: { ru: "Убрать время", en: "Remove time", es: "Quitar hora", de: "Zeit entfernen", fr: "Retirer l'heure", pl: "Usuń godzinę" },
  setEndTime: { ru: "Добавить конец", en: "Add end", es: "Añadir fin", de: "Ende hinzufügen", fr: "Ajouter fin", pl: "Dodaj koniec" },
  done: { ru: "Готово", en: "Done", es: "Listo", de: "Fertig", fr: "Terminé", pl: "Gotowe" },
  hours: { ru: "Часы", en: "Hours", es: "Horas", de: "Stunden", fr: "Heures", pl: "Godziny" },
  minutes: { ru: "Минуты", en: "Minutes", es: "Minutos", de: "Minuten", fr: "Minutes", pl: "Minuty" },
  needDateFirst: { ru: "Сначала выберите дату", en: "Pick a date first", es: "Primero elige una fecha", de: "Zuerst Datum wählen", fr: "Choisissez d'abord une date", pl: "Najpierw wybierz datę" },

  // Дни недели (короткие)
  wdMon: { ru: "Пн", en: "Mon", es: "Lu", de: "Mo", fr: "Lun", pl: "Pon" },
  wdTue: { ru: "Вт", en: "Tue", es: "Ma", de: "Di", fr: "Mar", pl: "Wt" },
  wdWed: { ru: "Ср", en: "Wed", es: "Mi", de: "Mi", fr: "Mer", pl: "Śr" },
  wdThu: { ru: "Чт", en: "Thu", es: "Ju", de: "Do", fr: "Jeu", pl: "Czw" },
  wdFri: { ru: "Пт", en: "Fri", es: "Vi", de: "Fr", fr: "Ven", pl: "Pt" },
  wdSat: { ru: "Сб", en: "Sat", es: "Sá", de: "Sa", fr: "Sam", pl: "So" },
  wdSun: { ru: "Вс", en: "Sun", es: "Do", de: "So", fr: "Dim", pl: "Nd" },
  repeatOn: { ru: "Повторять по дням", en: "Repeat on", es: "Repetir los", de: "Wiederholen an", fr: "Répéter les", pl: "Powtarzaj w dni" },
  every: { ru: "Каждые", en: "Every", es: "Cada", de: "Alle", fr: "Tous les", pl: "Co" },
  unitDays: { ru: "дн.", en: "days", es: "días", de: "Tage", fr: "jours", pl: "dni" },
  unitWeeks: { ru: "нед.", en: "weeks", es: "sem.", de: "Wochen", fr: "sem.", pl: "tyg." },
  unitMonths: { ru: "мес.", en: "months", es: "meses", de: "Monate", fr: "mois", pl: "mies." },
  ends: { ru: "Окончание", en: "Ends", es: "Termina", de: "Endet", fr: "Fin", pl: "Koniec" },
  endNever: { ru: "Никогда", en: "Never", es: "Nunca", de: "Nie", fr: "Jamais", pl: "Nigdy" },
  endOnDate: { ru: "По дате", en: "On date", es: "En fecha", de: "An Datum", fr: "À une date", pl: "W dniu" },
  endAfter: { ru: "После N повторов", en: "After N times", es: "Tras N veces", de: "Nach N Malen", fr: "Après N fois", pl: "Po N razach" },
  occurrences: { ru: "повторов", en: "times", es: "veces", de: "Mal", fr: "fois", pl: "razy" },
  nextOccurrence: { ru: "Следующее повторение", en: "Next occurrence", es: "Próxima repetición", de: "Nächste Wiederholung", fr: "Prochaine occurrence", pl: "Następne powtórzenie" },
  seriesEnded: { ru: "Серия завершается на этой задаче", en: "Series ends with this task", es: "La serie termina con esta tarea", de: "Serie endet mit dieser Aufgabe", fr: "La série se termine avec cette tâche", pl: "Seria kończy się na tym zadaniu" },
  recurrenceNeedsDate: { ru: "Укажите дедлайн, чтобы включить повторение", en: "Set a deadline to enable recurrence", es: "Establece una fecha límite para activar la repetición", de: "Frist setzen, um Wiederholung zu aktivieren", fr: "Définissez une échéance pour activer la répétition", pl: "Ustaw termin, aby włączyć powtarzanie" },

  // --- Ошибки ---
  somethingWrong: { ru: "Что-то пошло не так", en: "Something went wrong", es: "Algo salió mal", de: "Etwas ist schiefgelaufen", fr: "Une erreur est survenue", pl: "Coś poszło nie tak" },
  unexpectedError: { ru: "Произошла непредвиденная ошибка. Ваши данные сохранены — попробуйте", en: "An unexpected error occurred. Your data is safe — please try", es: "Ocurrió un error inesperado. Tus datos están a salvo — inténtalo", de: "Ein unerwarteter Fehler ist aufgetreten. Deine Daten sind sicher — versuche es", fr: "Une erreur inattendue s'est produite. Vos données sont sauvegardées — réessayez", pl: "Wystąpił nieoczekiwany błąd. Twoje dane są bezpieczne — spróbuj" },

  // --- Приоритеты ---
  priorityHigh: { ru: "Высокий", en: "High", es: "Alta", de: "Hoch", fr: "Élevée", pl: "Wysoki" },
  priorityMedium: { ru: "Средний", en: "Medium", es: "Media", de: "Mittel", fr: "Moyenne", pl: "Średni" },
  priorityLow: { ru: "Низкий", en: "Low", es: "Baja", de: "Niedrig", fr: "Faible", pl: "Niski" },

  // --- Повторение ---
  recNone: { ru: "Не повторяется", en: "Does not repeat", es: "No se repite", de: "Wiederholt sich nicht", fr: "Ne se répète pas", pl: "Nie powtarza się" },
  recDaily: { ru: "Ежедневно", en: "Daily", es: "Diariamente", de: "Täglich", fr: "Quotidien", pl: "Codziennie" },
  recWeekly: { ru: "Еженедельно", en: "Weekly", es: "Semanalmente", de: "Wöchentlich", fr: "Hebdomadaire", pl: "Co tydzień" },
  recMonthly: { ru: "Ежемесячно", en: "Monthly", es: "Mensualmente", de: "Monatlich", fr: "Mensuel", pl: "Co miesiąc" },

  // --- Колонки новой доски ---
  colTodo: { ru: "К выполнению", en: "To Do", es: "Por hacer", de: "Zu erledigen", fr: "À faire", pl: "Do zrobienia" },
  colDoing: { ru: "В работе", en: "Doing", es: "En curso", de: "In Arbeit", fr: "En cours", pl: "W trakcie" },
  colDone: { ru: "Готово", en: "Done", es: "Hecho", de: "Erledigt", fr: "Terminé", pl: "Zrobione" },
  colBlocked: { ru: "Заблокировано", en: "Blocked", es: "Bloqueado", de: "Blockiert", fr: "Bloqué", pl: "Zablokowane" },

  // --- Резервное копирование ---
  exportBackup: { ru: "Экспорт", en: "Export", es: "Exportar", de: "Export", fr: "Exporter", pl: "Eksport" },
  importBackup: { ru: "Импорт", en: "Import", es: "Importar", de: "Import", fr: "Importer", pl: "Import" },
  importDataTitle: { ru: "Импорт данных", en: "Import data", es: "Importar datos", de: "Daten importieren", fr: "Importer les données", pl: "Import danych" },
  importDataDesc: { ru: "Импорт полностью заменит все текущие доски, задачи, метки и шаблоны данными из файла. Рекомендуем сначала сделать экспорт.", en: "Importing will completely replace all current boards, tasks, labels and templates with the data from the file. We recommend exporting first.", es: "La importación reemplazará por completo todos los tableros, tareas, etiquetas y plantillas actuales con los datos del archivo. Recomendamos exportar primero.", de: "Der Import ersetzt alle aktuellen Boards, Aufgaben, Labels und Vorlagen vollständig durch die Daten aus der Datei. Wir empfehlen, zuerst zu exportieren.", fr: "L'importation remplacera entièrement tous les tableaux, tâches, étiquettes et modèles actuels par les données du fichier. Nous recommandons d'exporter d'abord.", pl: "Import całkowicie zastąpi wszystkie bieżące tablice, zadania, etykiety i szablony danymi z pliku. Zalecamy najpierw wykonać eksport." },
  chooseFile: { ru: "Выбрать файл…", en: "Choose file…", es: "Elegir archivo…", de: "Datei wählen…", fr: "Choisir un fichier…", pl: "Wybierz plik…" },
  importFailed: { ru: "Не удалось импортировать файл", en: "Failed to import file", es: "No se pudo importar el archivo", de: "Datei konnte nicht importiert werden", fr: "Échec de l'importation du fichier", pl: "Nie udało się zaimportować pliku" },

  // --- Ошибки (экраны) ---
  tryAgain: { ru: "Попробовать снова", en: "Try again", es: "Intentar de nuevo", de: "Erneut versuchen", fr: "Réessayer", pl: "Spróbuj ponownie" },
  reloadApp: { ru: "Перезагрузить приложение", en: "Reload app", es: "Recargar la app", de: "App neu laden", fr: "Recharger l'application", pl: "Przeładuj aplikację" },
  unexpectedErrorFull: { ru: "Произошла непредвиденная ошибка. Ваши данные сохранены — попробуйте перезагрузить этот раздел.", en: "An unexpected error occurred. Your data is safe — try reloading this section.", es: "Ocurrió un error inesperado. Tus datos están a salvo — intenta recargar esta sección.", de: "Ein unerwarteter Fehler ist aufgetreten. Deine Daten sind sicher — versuche, diesen Bereich neu zu laden.", fr: "Une erreur inattendue s'est produite. Vos données sont sauvegardées — essayez de recharger cette section.", pl: "Wystąpił nieoczekiwany błąd. Twoje dane są bezpieczne — spróbuj przeładować tę sekcję." },
  undoAction: { ru: "Отменить", en: "Undo", es: "Deshacer", de: "Rückgängig", fr: "Annuler", pl: "Cofnij" },
  newBoardName: { ru: "Новая доска", en: "New board", es: "Nuevo tablero", de: "Neues Board", fr: "Nouveau tableau", pl: "Nowa tablica" },
  asyncErrorMsg: { ru: "Непредвиденная ошибка. Действие не выполнено.", en: "Unexpected error. The action was not completed.", es: "Error inesperado. La acción no se completó.", de: "Unerwarteter Fehler. Die Aktion wurde nicht abgeschlossen.", fr: "Erreur inattendue. L'action n'a pas été effectuée.", pl: "Nieoczekiwany błąd. Akcja nie została wykonana." },
  errLoadData: { ru: "Не удалось загрузить данные", en: "Failed to load data", es: "No se pudieron cargar los datos", de: "Daten konnten nicht geladen werden", fr: "Échec du chargement des données", pl: "Nie udało się załadować danych" },
  errInitSync: { ru: "Не удалось инициализировать синхронизацию", en: "Failed to initialize sync", es: "No se pudo inicializar la sincronización", de: "Synchronisierung konnte nicht initialisiert werden", fr: "Échec de l'initialisation de la synchronisation", pl: "Nie udało się zainicjować synchronizacji" },
  errFileCorrupt: { ru: "Файл повреждён или не является корректным JSON", en: "The file is corrupted or not valid JSON", es: "El archivo está dañado o no es JSON válido", de: "Die Datei ist beschädigt oder kein gültiges JSON", fr: "Le fichier est corrompu ou n'est pas un JSON valide", pl: "Plik jest uszkodzony lub nie jest prawidłowym JSON" },
  errNotBackup: { ru: "Файл не является резервной копией этого приложения", en: "The file is not a backup of this app", es: "El archivo no es una copia de seguridad de esta app", de: "Die Datei ist kein Backup dieser App", fr: "Le fichier n'est pas une sauvegarde de cette application", pl: "Plik nie jest kopią zapasową tej aplikacji" },
  errCreateRecurring: { ru: "Не удалось создать следующую повторяющуюся задачу", en: "Failed to create the next recurring task", es: "No se pudo crear la próxima tarea recurrente", de: "Nächste wiederkehrende Aufgabe konnte nicht erstellt werden", fr: "Échec de la création de la prochaine tâche récurrente", pl: "Nie udało się utworzyć następnego powtarzalnego zadania" },
  errorAiGenerationFailed: { ru: "Ошибка генерации ИИ", en: "AI Generation failed", es: "Fallo en la generación de IA", de: "KI-Generierung fehlgeschlagen", fr: "Échec de la génération IA", pl: "Błąd generacji AI" },
  burndownChart: { ru: "Сгорание задач (Burndown)", en: "Burndown Chart", es: "Gráfico de trabajo pendiente", de: "Burndown-Diagramm", fr: "Graphique d'avancement", pl: "Wykres spalania" },

  // --- API-токены для ИИ-агентов ---
  apiTokensHeading: { ru: "API для ИИ-агентов", en: "API for AI agents", es: "API para agentes de IA", de: "API für KI-Agenten", fr: "API pour agents IA", pl: "API dla agentów AI" },
  apiSignInPrompt: { ru: "Войдите в облачный аккаунт, чтобы создавать API-токены для доступа ИИ-агентов к вашим задачам.", en: "Sign in to a cloud account to create API tokens that let AI agents access your tasks.", es: "Inicia sesión en una cuenta en la nube para crear tokens de API que permitan a los agentes de IA acceder a tus tareas.", de: "Melde dich bei einem Cloud-Konto an, um API-Tokens zu erstellen, mit denen KI-Agenten auf deine Aufgaben zugreifen können.", fr: "Connectez-vous à un compte cloud pour créer des jetons d'API permettant aux agents IA d'accéder à vos tâches.", pl: "Zaloguj się do konta w chmurze, aby tworzyć tokeny API umożliwiające agentom AI dostęp do zadań." },
  apiIntro: { ru: "Личный REST API даёт внешнему ИИ-агенту доступ к вашим задачам: читать, создавать, обновлять и удалять. Аутентификация — по персональному токену.", en: "A personal REST API gives an external AI agent access to your tasks: read, create, update and delete. Authentication is via a personal token.", es: "Una API REST personal da a un agente de IA externo acceso a tus tareas: leer, crear, actualizar y eliminar. La autenticación es mediante un token personal.", de: "Eine persönliche REST-API gibt einem externen KI-Agenten Zugriff auf deine Aufgaben: lesen, erstellen, aktualisieren und löschen. Die Authentifizierung erfolgt über ein persönliches Token.", fr: "Une API REST personnelle donne à un agent IA externe accès à vos tâches : lire, créer, mettre à jour et supprimer. L'authentification se fait via un jeton personnel.", pl: "Osobiste API REST daje zewnętrznemu agentowi AI dostęp do zadań: odczyt, tworzenie, aktualizacja i usuwanie. Uwierzytelnianie odbywa się za pomocą osobistego tokenu." },
  tokenNameLabel: { ru: "Название токена", en: "Token name", es: "Nombre del token", de: "Token-Name", fr: "Nom du jeton", pl: "Nazwa tokenu" },
  tokenNamePlaceholder: { ru: "Напр. Cursor-агент", en: "E.g. Cursor agent", es: "P. ej. agente Cursor", de: "z. B. Cursor-Agent", fr: "P. ex. agent Cursor", pl: "Np. agent Cursor" },
  createToken: { ru: "Создать токен", en: "Create token", es: "Crear token", de: "Token erstellen", fr: "Créer un jeton", pl: "Utwórz token" },
  copyTokenNow: { ru: "Скопируйте токен сейчас — он больше не будет показан", en: "Copy the token now — it won't be shown again", es: "Copia el token ahora — no se mostrará de nuevo", de: "Kopiere das Token jetzt — es wird nicht erneut angezeigt", fr: "Copiez le jeton maintenant — il ne sera plus affiché", pl: "Skopiuj token teraz — nie zostanie ponownie pokazany" },
  tokenSavedHide: { ru: "Я сохранил токен, скрыть", en: "I saved the token, hide it", es: "Guardé el token, ocultar", de: "Token gespeichert, ausblenden", fr: "J'ai enregistré le jeton, masquer", pl: "Zapisałem token, ukryj" },
  noTokensYet: { ru: "Токенов пока нет.", en: "No tokens yet.", es: "Aún no hay tokens.", de: "Noch keine Tokens.", fr: "Aucun jeton pour l'instant.", pl: "Brak tokenów." },
  tokenUsedAt: { ru: "использован", en: "used", es: "usado", de: "verwendet", fr: "utilisé", pl: "użyty" },
  tokenNotUsedYet: { ru: "ещё не использован", en: "not used yet", es: "aún no usado", de: "noch nicht verwendet", fr: "pas encore utilisé", pl: "jeszcze nieużyty" },
  revokeToken: { ru: "Отозвать токен", en: "Revoke token", es: "Revocar token", de: "Token widerrufen", fr: "Révoquer le jeton", pl: "Odwołaj token" },
  howToConnectAgent: { ru: "Как подключить агента (REST API)", en: "How to connect an agent (REST API)", es: "Cómo conectar un agente (REST API)", de: "So verbindest du einen Agenten (REST-API)", fr: "Comment connecter un agent (API REST)", pl: "Jak podłączyć agenta (REST API)" },
  baseUrlLabel: { ru: "Базовый URL", en: "Base URL", es: "URL base", de: "Basis-URL", fr: "URL de base", pl: "Bazowy URL" },
  urlAfterSupabase: { ru: "URL появится после настройки Supabase", en: "The URL will appear after Supabase is configured", es: "La URL aparecerá tras configurar Supabase", de: "Die URL erscheint, nachdem Supabase konfiguriert wurde", fr: "L'URL apparaîtra après la configuration de Supabase", pl: "URL pojawi się po skonfigurowaniu Supabase" },
  authLabel: { ru: "Аутентификация", en: "Authentication", es: "Autenticación", de: "Authentifizierung", fr: "Authentification", pl: "Uwierzytelnianie" },
  yourToken: { ru: "ваш токен", en: "your token", es: "tu token", de: "dein Token", fr: "votre jeton", pl: "twój token" },
  endpointsLabel: { ru: "Эндпоинты", en: "Endpoints", es: "Endpoints", de: "Endpunkte", fr: "Points de terminaison", pl: "Punkty końcowe" },
  epBoards: { ru: "доски и колонки", en: "boards and columns", es: "tableros y columnas", de: "Boards und Spalten", fr: "tableaux et colonnes", pl: "tablice i kolumny" },
  epTasksList: { ru: "список задач", en: "list of tasks", es: "lista de tareas", de: "Aufgabenliste", fr: "liste des tâches", pl: "lista zadań" },
  epSearch: { ru: "поиск", en: "search", es: "búsqueda", de: "Suche", fr: "recherche", pl: "szukaj" },
  epOneTask: { ru: "одна задача", en: "a single task", es: "una tarea", de: "eine Aufgabe", fr: "une tâche", pl: "jedno zadanie" },
  epCreateTask: { ru: "создать задачу", en: "create a task", es: "crear una tarea", de: "Aufgabe erstellen", fr: "créer une tâche", pl: "utwórz zadanie" },
  epUpdateTask: { ru: "обновить задачу", en: "update a task", es: "actualizar una tarea", de: "Aufgabe aktualisieren", fr: "mettre à jour une tâche", pl: "zaktualizuj zadanie" },
  epDeleteTask: { ru: "удалить задачу", en: "delete a task", es: "eliminar una tarea", de: "Aufgabe löschen", fr: "supprimer une tâche", pl: "usuń zadanie" },
  exampleCreateTask: { ru: "Пример: создать задачу", en: "Example: create a task", es: "Ejemplo: crear una tarea", de: "Beispiel: Aufgabe erstellen", fr: "Exemple : créer une tâche", pl: "Przykład: utwórz zadanie" },
  taskFieldsNote: { ru: "Без указания доски задача попадёт в первую колонку первой доски.", en: "Without specifying a board, the task goes to the first column of the first board.", es: "Sin especificar un tablero, la tarea va a la primera columna del primer tablero.", de: "Ohne Angabe eines Boards landet die Aufgabe in der ersten Spalte des ersten Boards.", fr: "Sans préciser de tableau, la tâche est placée dans la première colonne du premier tableau.", pl: "Bez podania tablicy zadanie trafia do pierwszej kolumny pierwszej tablicy." },
  taskFieldsPrefix: { ru: "Поля задачи:", en: "Task fields:", es: "Campos de la tarea:", de: "Aufgabenfelder:", fr: "Champs de la tâche :", pl: "Pola zadania:" },
  copyAction: { ru: "Копировать", en: "Copy", es: "Copiar", de: "Kopieren", fr: "Copier", pl: "Kopiuj" },
  orWord: { ru: "или", en: "or", es: "o", de: "oder", fr: "ou", pl: "lub" },
  epDiscovery: { ru: "описание API (для ИИ, без токена)", en: "API description (for AI, no token)", es: "descripción de la API (para IA, sin token)", de: "API-Beschreibung (für KI, ohne Token)", fr: "description de l'API (pour l'IA, sans jeton)", pl: "opis API (dla AI, bez tokenu)" },
  epWhoami: { ru: "кто владелец токена + счётчики", en: "token owner + counts", es: "propietario del token + conteos", de: "Token-Besitzer + Zähler", fr: "propriétaire du jeton + compteurs", pl: "właściciel tokenu + liczniki" },
  epBatch: { ru: "создать до 50 задач за раз", en: "create up to 50 tasks at once", es: "crear hasta 50 tareas a la vez", de: "bis zu 50 Aufgaben auf einmal erstellen", fr: "créer jusqu'à 50 tâches d'un coup", pl: "utwórz do 50 zadań naraz" },
  epCalendarFeed: { ru: "iCal-фид (подписка из Google/Apple/Outlook)", en: "iCal feed (subscribe from Google/Apple/Outlook)", es: "feed iCal (suscríbete desde Google/Apple/Outlook)", de: "iCal-Feed (in Google/Apple/Outlook abonnieren)", fr: "flux iCal (abonnement depuis Google/Apple/Outlook)", pl: "kanał iCal (subskrybuj z Google/Apple/Outlook)" },
  apiV11Note: { ru: "Новое: все пути работают и с префиксом /v1; заголовок Idempotency-Key на POST защищает от дублей; GET /tasks отдаёт { items, nextCursor, total } с сортировкой (sort) и пагинацией (cursor); ошибки содержат стабильный error.code.", en: "New: every path also works under /v1; an Idempotency-Key header on POST prevents duplicates; GET /tasks returns { items, nextCursor, total } with sorting (sort) and pagination (cursor); errors carry a stable error.code.", es: "Nuevo: cada ruta también funciona bajo /v1; el encabezado Idempotency-Key en POST evita duplicados; GET /tasks devuelve { items, nextCursor, total } con orden (sort) y paginación (cursor); los errores incluyen un error.code estable.", de: "Neu: jeder Pfad funktioniert auch unter /v1; ein Idempotency-Key-Header bei POST verhindert Duplikate; GET /tasks liefert { items, nextCursor, total } mit Sortierung (sort) und Paginierung (cursor); Fehler enthalten einen stabilen error.code.", fr: "Nouveau : chaque chemin fonctionne aussi sous /v1 ; l'en-tête Idempotency-Key sur POST évite les doublons ; GET /tasks renvoie { items, nextCursor, total } avec tri (sort) et pagination (cursor) ; les erreurs portent un error.code stable.", pl: "Nowość: każda ścieżka działa też pod /v1; nagłówek Idempotency-Key przy POST zapobiega duplikatom; GET /tasks zwraca { items, nextCursor, total } z sortowaniem (sort) i paginacją (cursor); błędy zawierają stabilny error.code." },
  calendarFeedLabel: { ru: "Подписка на календарь (iCal)", en: "Calendar subscription (iCal)", es: "Suscripción al calendario (iCal)", de: "Kalender-Abo (iCal)", fr: "Abonnement au calendrier (iCal)", pl: "Subskrypcja kalendarza (iCal)" },
  calendarFeedNote: { ru: "Вставьте этот URL (подставив сохранённый токен вместо <token>) в «Добавить по URL» в Google/Apple/Outlook Календаре.", en: "Paste this URL (with your saved token in place of <token>) into 'Add by URL' in Google/Apple/Outlook Calendar.", es: "Pega esta URL (con tu token guardado en lugar de <token>) en 'Añadir por URL' en Google/Apple/Outlook Calendar.", de: "Füge diese URL (mit deinem gespeicherten Token statt <token>) unter 'Per URL hinzufügen' in Google/Apple/Outlook-Kalender ein.", fr: "Collez cette URL (avec votre jeton enregistré à la place de <token>) dans « Ajouter par URL » dans Google/Apple/Outlook Agenda.", pl: "Wklej ten URL (z zapisanym tokenem zamiast <token>) w „Dodaj przez URL” w Kalendarzu Google/Apple/Outlook." },
  epOpenapi: { ru: "OpenAPI-спецификация", en: "OpenAPI spec", es: "especificación OpenAPI", de: "OpenAPI-Spezifikation", fr: "spécification OpenAPI", pl: "specyfikacja OpenAPI" },
  aiTipNote: { ru: "Для ИИ: доску, колонку и метки можно указывать по названию (метки создаются автоматически), а срок — свободным текстом: «today», «завтра», «+2d», «next monday» или ISO. Начните с GET / — там полное описание API.", en: "For AI: reference board, column and labels by name (labels are auto-created), and set the due date in free text: 'today', 'tomorrow', '+2d', 'next monday' or ISO. Start with GET / for the full API description.", es: "Para IA: referencia tablero, columna y etiquetas por nombre (las etiquetas se crean solas) y define la fecha en texto libre: 'today', 'mañana', '+2d', 'next monday' o ISO. Empieza con GET / para la descripción completa.", de: "Für KI: Board, Spalte und Labels per Name angeben (Labels werden automatisch erstellt), Fälligkeit als Freitext: 'today', 'morgen', '+2d', 'next monday' oder ISO. Beginne mit GET / für die vollständige API-Beschreibung.", fr: "Pour l'IA : référencez tableau, colonne et étiquettes par nom (les étiquettes sont créées automatiquement) et définissez l'échéance en texte libre : 'today', 'demain', '+2d', 'next monday' ou ISO. Commencez par GET / pour la description complète.", pl: "Dla AI: tablicę, kolumnę i etykiety podawaj po nazwie (etykiety tworzą się automatycznie), a termin jako tekst: 'today', 'jutro', '+2d', 'next monday' lub ISO. Zacznij od GET / — pełny opis API." },

  // --- Демо-данные (первый запуск) ---
  seedBoardName: { ru: "Мои задачи", en: "My tasks", es: "Mis tareas", de: "Meine Aufgaben", fr: "Mes tâches", pl: "Moje zadania" },
  seedLabelDesign: { ru: "Дизайн", en: "Design", es: "Diseño", de: "Design", fr: "Design", pl: "Projekt" },
  seedLabelDev: { ru: "Разработка", en: "Development", es: "Desarrollo", de: "Entwicklung", fr: "Développement", pl: "Programowanie" },
  seedLabelUrgent: { ru: "Срочно", en: "Urgent", es: "Urgente", de: "Dringend", fr: "Urgent", pl: "Pilne" },
  seedTask1Title: { ru: "Продумать структуру приложения", en: "Plan the app structure", es: "Planificar la estructura de la app", de: "App-Struktur planen", fr: "Planifier la structure de l'application", pl: "Zaplanuj strukturę aplikacji" },
  seedTask1Desc: { ru: "Определить основные экраны и навигацию.", en: "Define the main screens and navigation.", es: "Definir las pantallas principales y la navegación.", de: "Die wichtigsten Bildschirme und die Navigation definieren.", fr: "Définir les écrans principaux et la navigation.", pl: "Zdefiniuj główne ekrany i nawigację." },
  seedSub1: { ru: "Список досок", en: "Board list", es: "Lista de tableros", de: "Board-Liste", fr: "Liste des tableaux", pl: "Lista tablic" },
  seedSub2: { ru: "Экран календаря", en: "Calendar screen", es: "Pantalla de calendario", de: "Kalenderansicht", fr: "Écran du calendrier", pl: "Ekran kalendarza" },
  seedTask2Title: { ru: "Собрать референсы по дизайну", en: "Collect design references", es: "Recopilar referencias de diseño", de: "Design-Referenzen sammeln", fr: "Rassembler des références de design", pl: "Zbierz referencje projektowe" },
  seedTask3Title: { ru: "Реализовать drag-and-drop", en: "Implement drag-and-drop", es: "Implementar arrastrar y soltar", de: "Drag-and-drop umsetzen", fr: "Implémenter le glisser-déposer", pl: "Zaimplementuj przeciąganie i upuszczanie" },
  seedTask3Desc: { ru: "Перетаскивание карточек между колонками.", en: "Dragging cards between columns.", es: "Arrastrar tarjetas entre columnas.", de: "Karten zwischen Spalten ziehen.", fr: "Glisser des cartes entre les colonnes.", pl: "Przeciąganie kart między kolumnami." },
  seedTask4Title: { ru: "Настроить проект", en: "Set up the project", es: "Configurar el proyecto", de: "Projekt einrichten", fr: "Configurer le projet", pl: "Skonfiguruj projekt" },

  // --- Уведомления о дедлайнах ---
  notifDeadlineSoon: { ru: "Скоро дедлайн", en: "Deadline soon", es: "Fecha límite próxima", de: "Frist bald fällig", fr: "Échéance proche", pl: "Zbliża się termin" },
  notifDeadlineNow: { ru: "Дедлайн наступил", en: "Deadline reached", es: "Fecha límite alcanzada", de: "Frist erreicht", fr: "Échéance atteinte", pl: "Termin nadszedł" },
  notifDueToday: { ru: "Задача на сегодня", en: "Task due today", es: "Tarea para hoy", de: "Aufgabe für heute", fr: "Tâche pour aujourd'hui", pl: "Zadanie na dziś" },
  googleAuthRejected: { ru: "Авторизация отклонена", en: "Authorization rejected", es: "Autorización rechazada", de: "Autorisierung abgelehnt", fr: "Autorisation refusée", pl: "Autoryzacja odrzucona" },
  errBackupFieldCorrupt: { ru: "Повреждённое поле резервной копии", en: "Corrupted backup field", es: "Campo de copia de seguridad dañado", de: "Beschädigtes Backup-Feld", fr: "Champ de sauvegarde corrompu", pl: "Uszkodzone pole kopii zapasowej" },
  errNoSupabaseSession: { ru: "Нет активной сессии Supabase", en: "No active Supabase session", es: "No hay sesión activa de Supabase", de: "Keine aktive Supabase-Sitzung", fr: "Aucune session Supabase active", pl: "Brak aktywnej sesji Supabase" },

  // --- Помодоро ---
  pomodoroDoneTitle: { ru: "Помидор завершён", en: "Pomodoro complete", es: "Pomodoro completado", de: "Pomodoro abgeschlossen", fr: "Pomodoro terminé", pl: "Pomodoro zakończone" },
  pomodoroDoneBody: { ru: "25 минут фокуса позади. Время перерыва!", en: "25 minutes of focus done. Time for a break!", es: "25 minutos de concentración hechos. ¡Hora de un descanso!", de: "25 Minuten Fokus geschafft. Zeit für eine Pause!", fr: "25 minutes de concentration terminées. C'est la pause !", pl: "25 minut skupienia za tobą. Czas na przerwę!" },
  breakDoneTitle: { ru: "Перерыв окончен", en: "Break over", es: "Descanso terminado", de: "Pause vorbei", fr: "Pause terminée", pl: "Przerwa zakończona" },
  breakDoneBody: { ru: "Пора вернуться к задаче.", en: "Time to get back to your task.", es: "Hora de volver a tu tarea.", de: "Zeit, zur Aufgabe zurückzukehren.", fr: "Il est temps de reprendre votre tâche.", pl: "Czas wrócić do zadania." },
  hoursShort: { ru: "ч", en: "h", es: "h", de: "Std.", fr: "h", pl: "godz." },
  minutesShort: { ru: "мин", en: "min", es: "min", de: "Min.", fr: "min", pl: "min" },
  lessThanMinute: { ru: "меньше минуты", en: "less than a minute", es: "menos de un minuto", de: "weniger als eine Minute", fr: "moins d'une minute", pl: "mniej niż minuta" },

  // --- Горячие клавиши ---
  hkCommandPalette: { ru: "Командная палитра", en: "Command palette", es: "Paleta de comandos", de: "Befehlspalette", fr: "Palette de commandes", pl: "Paleta poleceń" },
  hkQuickAdd: { ru: "Быстрая задача", en: "Quick add task", es: "Añadir tarea rápida", de: "Schnell hinzufügen", fr: "Ajout rapide", pl: "Szybkie dodawanie" },
  hkCreateToday: { ru: "Задача на сегодня", en: "Task due today", es: "Tarea para hoy", de: "Aufgabe für heute", fr: "Tâche pour aujourd'hui", pl: "Zadanie na dziś" },
  hkCreateBoard: { ru: "Новая доска", en: "New board", es: "Nuevo tablero", de: "Neues Board", fr: "Nouveau tableau", pl: "Nowa tablica" },
  hkToggleMenu: { ru: "Открыть меню", en: "Toggle menu", es: "Alternar menú", de: "Menü umschalten", fr: "Basculer le menu", pl: "Przełącz menu" },
  hkGoBoard: { ru: "Перейти: Доски", en: "Go to boards", es: "Ir a tableros", de: "Zu Boards", fr: "Aller aux tableaux", pl: "Idź do tablic" },
  hkGoCalendar: { ru: "Перейти: Календарь", en: "Go to calendar", es: "Ir al calendario", de: "Zum Kalender", fr: "Aller au calendrier", pl: "Idź do kalendarza" },
  hkGoViews: { ru: "Перейти: Todo", en: "Go to Todo", es: "Ir a Todo", de: "Zu Todo", fr: "Aller à Todo", pl: "Idź do Todo" },

  // --- Облачная синхронизация ---
  syncDisabledTitle: { ru: "Синхронизация отключена", en: "Sync disabled", es: "Sincronización desactivada", de: "Synchronisierung deaktiviert", fr: "Synchronisation désactivée", pl: "Synchronizacja wyłączona" },
  syncDisabledDesc: { ru: "Ключи Supabase не настроены в файле .env. Приложение работает исключительно в локальном режиме.", en: "Supabase keys are not configured in the .env file. The app is running strictly in local-only mode.", es: "Las claves de Supabase no están configuradas en el archivo .env. La aplicación funciona solo en modo local.", de: "Supabase-Schlüssel sind in der .env-Datei nicht konfiguriert. Die App läuft im reinen lokalen Modus.", fr: "Les clés Supabase ne sont pas configurées dans le fichier .env. L'application s'exécute uniquement en mode local.", pl: "Klucze Supabase nie są skonfigurowane w pliku .env. Aplikacja działa wyłącznie w trybie lokalnym." },
  localModeActive: { ru: "Локальный режим активен", en: "Local mode active", es: "Modo local activo", de: "Lokaler Modus aktiv", fr: "Mode local actif", pl: "Tryb lokalny aktywny" },
  localModeDesc: { ru: "Все данные сохраняются локально на этом устройстве. Войдите в аккаунт, чтобы включить облачную синхронизацию.", en: "All data is saved locally on this device. Sign in to enable cloud synchronization.", es: "Todos los datos se guardan localmente en este dispositivo. Inicia sesión para habilitar la sincronización en la nube.", de: "Alle Daten werden lokal auf diesem Gerät gespeichert. Melde dich an, um die Cloud-Synchronisierung zu aktivieren.", fr: "Toutes les données sont enregistrées localement sur cet appareil. Connectez-vous pour activer la synchronisation cloud.", pl: "Wszystkie dane są zapisywane lokalnie na tym urządzeniu. Zaloguj się, aby włączyć synchronizację w chmurze." },
  cloudSyncActive: { ru: "Облачная синхронизация активна", en: "Cloud sync active", es: "Sincronización en la nube activa", de: "Cloud-Synchronisierung aktiv", fr: "Synchronisation cloud active", pl: "Synchronizacja w chmurze aktywna" },
  signedInAs: { ru: "Вы вошли как:", en: "Signed in as:", es: "Sesión iniciada como:", de: "Angemeldet als:", fr: "Connecté en tant que :", pl: "Zalogowano jako:" },
  localDataFound: { ru: "Обнаружены локальные (офлайн) данные", en: "Local (offline) data found", es: "Se encontraron datos locales (sin conexión)", de: "Lokale (offline) Daten gefunden", fr: "Données locales (hors ligne) trouvées", pl: "Znaleziono dane lokalne (offline)" },
  localDataFoundDesc: { ru: "На этом устройстве сохранены ваши локальные офлайн доски и задачи. Вы можете перенести их в облако.", en: "Local offline boards and tasks found on this device. You can migrate them to the cloud.", es: "Tableros y tareas locales encontrados. Puedes migrarlos a la nube.", de: "Lokale Boards und Aufgaben gefunden. Sie können sie in die Cloud migrieren.", fr: "Tableaux et tâches locaux trouvés. Vous pouvez les migrer vers le cloud.", pl: "Znaleziono lokalne tablice i zadania. Możesz je przenieść do chmury." },
  syncOverwriteWarning: { ru: "Внимание: Загрузка локальных данных заменит текущие задачи в облаке.", en: "Warning: Uploading local data will overwrite your current cloud tasks.", es: "Advertencia: La carga de datos locales sobrescribirá tus tareas actuales en la nube.", de: "Achtung: Durch das Hochladen lokaler Daten werden Ihre aktuellen Cloud-Aufgaben überschrieben.", fr: "Attention : Le téléchargement de données locales écrasera vos tâches cloud actuelles.", pl: "Ostrzeżenie: Przesłanie danych lokalnych nadpisze bieżące zadania w chmurze." },
  uploadLocalToCloud: { ru: "Загрузить локальные данные в облако", en: "Upload local data to cloud", es: "Subir datos locales a la nube", de: "Lokale Daten in die Cloud hochladen", fr: "Télécharger les données locales vers le cloud", pl: "Prześlij dane lokalne do chmury" },
  syncSuccessMsg: { ru: "Локальные данные успешно загружены и синхронизированы с облаком!", en: "Local data successfully uploaded and synced with the cloud!", es: "¡Datos locales subidos y sincronizados con la nube con éxito!", de: "Lokale Daten erfolgreich hochgeladen und mit der Cloud synchronisiert!", fr: "Données locales téléchargées et synchronisées avec le cloud avec succès !", pl: "Dane lokalne zostały pomyślnie przesłane i zsynchronizowane z chmurą!" },
  cloudSyncHeading: { ru: "Облако и Синхронизация", en: "Cloud & Sync", es: "Nube y sincronización", de: "Cloud & Synchronisierung", fr: "Cloud & Synchro", pl: "Chmura i synchronizacja" },

  // --- Зависимости задач ---
  noOtherTasks: { ru: "На этой доске нет других задач", en: "No other tasks on this board", es: "No hay otras tareas en este tablero", de: "Keine anderen Aufgaben auf diesem Board", fr: "Aucune autre tâche sur ce tableau", pl: "Brak innych zadań na tej tablicy" },

  // --- Ошибки ---
  errSaveFailed: { ru: "Не удалось сохранить изменения", en: "Failed to save changes", es: "No se pudo guardar el cambio", de: "Änderungen konnten nicht gespeichert werden", fr: "Échec de l'enregistrement des modifications", pl: "Nie udało się zapisać zmian" },
} satisfies Record<string, Entry>

export type TranslationKey = keyof typeof DICT

/** Тип функции перевода, возвращаемой useI18n(). */
export type TranslationFn = (key: TranslationKey) => string

const DATE_LOCALES: Record<LocaleKey, Locale> = { ru, en: enUS, es, de, fr, pl }

const PRIORITY_KEY: Record<Priority, TranslationKey> = {
  high: "priorityHigh",
  medium: "priorityMedium",
  low: "priorityLow",
}

const RECURRENCE_KEY: Record<Recurrence, TranslationKey> = {
  none: "recNone",
  daily: "recDaily",
  weekly: "recWeekly",
  monthly: "recMonthly",
}

/** Перевести ключ в конкретной локали (с запасным вариантом на ru). */
export function translate(key: TranslationKey, locale: LocaleKey): string {
  const entry = DICT[key]
  return entry[locale] ?? entry.ru
}

/**
 * Дефолтные колонки новой канбан-доски в текущей (сохранённой) локали: имя
 * локализуется, семантика закреплена в kind (ADR-0006). Используется в сторе
 * при создании доски — не хук, работает вне React.
 */
export function getDefaultColumns(
  locale: LocaleKey = getStoredLocale(),
): { name: string; kind: ColumnKind }[] {
  return [
    { name: translate("colTodo", locale), kind: "todo" },
    { name: translate("colDoing", locale), kind: "in_progress" },
    { name: translate("colBlocked", locale), kind: "blocked" },
    { name: translate("colDone", locale), kind: "done" },
  ]
}

export function useI18n() {
  const { locale } = useSettings()
  const t = (key: TranslationKey) => translate(key, locale)
  const priorityLabel = (p: Priority) => translate(PRIORITY_KEY[p], locale)
  const recurrenceLabel = (r: Recurrence) => translate(RECURRENCE_KEY[r], locale)
  return { t, locale, dateLocale: DATE_LOCALES[locale], priorityLabel, recurrenceLabel }
}

/** Только датовая локаль (без реактивного словаря). */
export function useDateLocale(): Locale {
  const { locale } = useSettings()
  return DATE_LOCALES[locale]
}
