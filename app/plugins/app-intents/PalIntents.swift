// Быстрые команды (App Intents) для pal.
// Файл копируется в ios/ плагином plugins/withPalIntents.js при сборке — правим его здесь.
//
// Команды:
//  • «Новая запись» — открывает pal и сразу начинает запись (через ссылку pal://record).
//  • «Последняя запись для Claude» — отдаёт текст последней записи (с шаблоном «саммари»).
//  • «Записи за период для Claude» — отдаёт записи за N дней (с шаблоном «рефлексия»).
// Текстовые команды не открывают приложение: читают базу pal напрямую.

import AppIntents
import Foundation
import SQLite3
import UIKit

// MARK: - чтение базы pal (Documents/SQLite/pal.db — там её держит expo-sqlite)

enum PalIntentError: Error, CustomLocalizedStringResourceConvertible {
  case noDatabase
  case empty

  var localizedStringResource: LocalizedStringResource {
    switch self {
    case .noDatabase: return "Открой pal хотя бы один раз."
    case .empty: return "Нет записей с текстом."
    }
  }
}

private struct PalRecord {
  let createdAt: Int64
  let text: String
}

private enum PalDB {
  static let defaultSummary =
    "вот расшифровка моей голосовой заметки. исправь неправильно распознанные названия (словарик: {словарик}), выдели суть, задачи и даты."
  static let defaultReflection =
    "вот мои записи за период. какие темы повторяются, что меня беспокоит, что радует, какие решения я откладываю. выдели 3–5 цитат, которые лучше всего передают моё состояние."

  static func open() throws -> OpaquePointer {
    let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
    let path = docs.appendingPathComponent("SQLite/pal.db").path
    guard FileManager.default.fileExists(atPath: path) else { throw PalIntentError.noDatabase }
    var db: OpaquePointer?
    guard sqlite3_open_v2(path, &db, SQLITE_OPEN_READWRITE, nil) == SQLITE_OK, let db else {
      throw PalIntentError.noDatabase
    }
    sqlite3_busy_timeout(db, 3000)
    return db
  }

  static func rows(_ db: OpaquePointer, _ sql: String, _ args: [Int64] = [], _ each: (OpaquePointer) -> Void) {
    var st: OpaquePointer?
    guard sqlite3_prepare_v2(db, sql, -1, &st, nil) == SQLITE_OK, let st else { return }
    defer { sqlite3_finalize(st) }
    for (i, v) in args.enumerated() { sqlite3_bind_int64(st, Int32(i + 1), v) }
    while sqlite3_step(st) == SQLITE_ROW { each(st) }
  }

  static func text(_ st: OpaquePointer, _ i: Int32) -> String? {
    guard sqlite3_column_type(st, i) != SQLITE_NULL, let c = sqlite3_column_text(st, i) else { return nil }
    return String(cString: c)
  }

  /// Настройки хранятся как JSON-значения (как в src/data/settings.ts).
  static func settings(_ db: OpaquePointer) -> [String: Any] {
    var out: [String: Any] = [:]
    rows(db, "SELECT key, value FROM settings") { st in
      guard let k = text(st, 0), let v = text(st, 1), let data = v.data(using: .utf8),
        let parsed = try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed])
      else { return }
      out[k] = parsed
    }
    return out
  }

  static func words(_ db: OpaquePointer) -> [String] {
    var out: [String] = []
    rows(db, "SELECT word FROM dictionary WHERE deleted = 0 ORDER BY word COLLATE NOCASE") { st in
      if let w = text(st, 0) { out.append(w) }
    }
    return out
  }

  static func records(_ db: OpaquePointer, sql: String, _ args: [Int64] = []) -> [PalRecord] {
    var out: [PalRecord] = []
    rows(db, sql, args) { st in
      let t = (text(st, 1) ?? text(st, 2) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
      if !t.isEmpty { out.append(PalRecord(createdAt: sqlite3_column_int64(st, 0), text: t)) }
    }
    return out
  }

  /// Как fillTemplate в src/lib/claude.ts.
  static func fill(_ template: String, settings: [String: Any], words: [String]) -> String {
    let useWords = (settings["dictionaryInPrompt"] as? Bool) ?? true
    if useWords && !words.isEmpty {
      return template.replacingOccurrences(of: "{словарик}", with: words.joined(separator: ", "))
    }
    var t = template
    if let re = try? NSRegularExpression(pattern: "\\s*\\(словарик:\\s*\\{словарик\\}\\)") {
      t = re.stringByReplacingMatches(in: t, range: NSRange(t.startIndex..., in: t), withTemplate: "")
    }
    return t.replacingOccurrences(of: "{словарик}", with: "")
  }

  static let months = [
    "Января", "Февраля", "Марта", "Апреля", "Мая", "Июня",
    "Июля", "Августа", "Сентября", "Октября", "Ноября", "Декабря",
  ]

  /// «[5 Декабря 2026, 14:03]» — как longDate + clock в src/lib/format.ts.
  static func stamp(_ ms: Int64) -> String {
    let d = Date(timeIntervalSince1970: TimeInterval(ms) / 1000)
    let c = Calendar.current.dateComponents([.day, .month, .year, .hour, .minute], from: d)
    let m = months[max(0, min(11, (c.month ?? 1) - 1))]
    return String(format: "[%d %@ %d, %02d:%02d]", c.day ?? 1, m, c.year ?? 2000, c.hour ?? 0, c.minute ?? 0)
  }
}

private let recordColumns = "created_at, transcript_edited, transcript_raw"

private enum PalText {
  static func latest(withTemplate: Bool) throws -> String {
    let db = try PalDB.open()
    defer { sqlite3_close(db) }
    let recs = PalDB.records(
      db,
      sql: """
        SELECT \(recordColumns) FROM recordings
        WHERE deleted = 0 AND COALESCE(transcript_edited, transcript_raw) <> ''
        ORDER BY created_at DESC LIMIT 1
        """)
    guard let r = recs.first else { throw PalIntentError.empty }
    let body = "\(PalDB.stamp(r.createdAt))\n\(r.text)"
    guard withTemplate else { return body }
    let s = PalDB.settings(db)
    let head = PalDB.fill(s["templateSummary"] as? String ?? PalDB.defaultSummary, settings: s, words: PalDB.words(db))
    return "\(head)\n\n\(body)"
  }

  static func period(days: Int, withTemplate: Bool) throws -> String {
    let db = try PalDB.open()
    defer { sqlite3_close(db) }
    let since = Int64(Date().timeIntervalSince1970 * 1000) - Int64(max(1, days)) * 86_400_000
    let recs = PalDB.records(
      db,
      sql: """
        SELECT \(recordColumns) FROM recordings
        WHERE deleted = 0 AND created_at >= ? ORDER BY created_at ASC
        """,
      [since])
    guard !recs.isEmpty else { throw PalIntentError.empty }
    let body = recs.map { "\(PalDB.stamp($0.createdAt))\n\($0.text)" }.joined(separator: "\n\n")
    guard withTemplate else { return body }
    let s = PalDB.settings(db)
    let head = PalDB.fill(s["templateReflection"] as? String ?? PalDB.defaultReflection, settings: s, words: PalDB.words(db))
    return "\(head)\n\n\(body)"
  }
}

// MARK: - команды

struct PalStartRecordingIntent: AppIntent {
  static let title: LocalizedStringResource = "Новая запись"
  static let openAppWhenRun: Bool = true

  @MainActor
  func perform() async throws -> some IntentResult {
    // даём приложению проснуться, потом передаём ссылку — её ловит экран src/app/record.tsx
    try? await Task.sleep(nanoseconds: 1_200_000_000)
    if let url = URL(string: "pal://record") {
      await UIApplication.shared.open(url)
    }
    return .result()
  }
}

struct PalLatestTextIntent: AppIntent {
  static let title: LocalizedStringResource = "Последняя запись для Claude"

  @Parameter(title: "С шаблоном", default: true)
  var withTemplate: Bool

  func perform() async throws -> some IntentResult & ReturnsValue<String> {
    .result(value: try PalText.latest(withTemplate: withTemplate))
  }
}

struct PalPeriodTextIntent: AppIntent {
  static let title: LocalizedStringResource = "Записи за период для Claude"

  @Parameter(title: "Дней", default: 7)
  var days: Int

  @Parameter(title: "С шаблоном", default: true)
  var withTemplate: Bool

  func perform() async throws -> some IntentResult & ReturnsValue<String> {
    .result(value: try PalText.period(days: days, withTemplate: withTemplate))
  }
}

// Готовые команды: появляются в «Быстрых командах» и в Siri без настройки.
struct PalAppShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: PalStartRecordingIntent(),
      phrases: ["Новая запись в \(.applicationName)", "Запиши в \(.applicationName)"],
      shortTitle: "Новая запись",
      systemImageName: "mic"
    )
    AppShortcut(
      intent: PalLatestTextIntent(),
      phrases: ["Последняя запись \(.applicationName)"],
      shortTitle: "Последняя запись",
      systemImageName: "text.quote"
    )
    AppShortcut(
      intent: PalPeriodTextIntent(),
      phrases: ["Записи \(.applicationName) за неделю"],
      shortTitle: "Записи за период",
      systemImageName: "calendar"
    )
  }
}
