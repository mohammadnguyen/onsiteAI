import UIKit
import XCTest

/// Somebody with the app in hand. What they do is in the trials.
@MainActor
class Person: XCTestCase {
  lazy var app = XCUIApplication(bundleIdentifier: "com.forey.app")
  lazy var phone = XCUIApplication(bundleIdentifier: "com.apple.springboard")
  let out = ProcessInfo.processInfo.environment["OUT"] ?? NSTemporaryDirectory()
  var pictures = 0
  var faults: [String] = []

  // MARK: The ways

  func turnWheels(_ hour: Int, _ minute: Int) {
    setWheels(hour, minute)
    rest(2)
    picture("wheels")
    tapOutside()
  }

  func turnAndCloseAtOnce(_ hour: Int, _ minute: Int) {
    setWheels(hour, minute == 0 ? 0 : minute - 1)
    rest(2)
    let wheels = app.pickerWheels
    let next = wheels.element(boundBy: 1).coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
      .withOffset(CGVector(dx: 0, dy: 32))
    Patience.without {
      next.tap()
      tapOutside()
    }
  }

  func flickAndClose(_ hour: Int, _ minute: Int) {
    setWheels(hour, minute)
    rest(2)
    let middle = app.pickerWheels.element(boundBy: 1).coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
    Patience.without {
      middle.press(forDuration: 0.02, thenDragTo: middle.withOffset(CGVector(dx: 0, dy: -90)), withVelocity: .fast, thenHoldForDuration: 0)
      tapOutside()
    }
  }

  func typeDigits(_ hour: Int, _ minute: Int) {
    app.pickerWheels.element(boundBy: 0).coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    rest(1)
    picture("number keys")
    if app.keyboards.count == 0 { say("  no number keys") }
    let of12 = hour % 12 == 0 ? 12 : hour % 12
    for digit in String(format: "%02d%02d", of12, minute) {
      let key = app.keys[String(digit)]
      if key.exists { tap(key) } else { say("  no key \(digit)") }
    }
    rest(1)
    picture("typed")
    tapOutside()
  }

  // MARK: The field and the line

  /// Opens the small window, lets "how" choose, and compares. Nil: no such time today.
  func choose(_ name: String, minutesAhead: Int, how: @MainActor (Int, Int) -> Void) -> Date? {
    let calendar = Calendar.current
    let earliest = Date().addingTimeInterval(TimeInterval(minutesAhead * 60))
    let at = calendar.nextDate(after: earliest, matching: DateComponents(second: 0), matchingPolicy: .nextTime)!
    guard calendar.isDateInToday(at) else { say("too late in the day for: \(name)"); return nil }
    let hour = calendar.component(.hour, from: at), minute = calendar.component(.minute, from: at)
    say("— \(name): \(String(format: "%02d:%02d", hour, minute))")

    let field = find("remind-time")
    reach(field)
    field.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    guard app.pickerWheels.firstMatch.waitForExistence(timeout: 8) else {
      say("  the wheels did not come; \(app.pickerWheels.count) of them")
      picture("no wheels")
      dump("no-wheels")
      faults.append(name + ": no wheels")
      return nil
    }
    how(hour, minute)
    rest(3)
    picture(name)
    let shows = time(in: texts(of: field)), says = time(in: line(name))
    say("  the field shows \(shows ?? "?") [\(texts(of: field))], the line says \(says ?? "?")")
    if shows == nil || shows != says {
      faults.append("\(name): the field shows \(shows ?? "?"), the line says \(says ?? "?")")
      say("  FAULT")
    }
    return at
  }

  func setWheels(_ hour: Int, _ minute: Int) {
    let wheels = app.pickerWheels
    say("  wheels: \(wheels.allElementsBoundByIndex.map { "\($0.value ?? "-")" })")
    let twelve = wheels.count > 2
    turn(wheels.element(boundBy: 0), to: twelve ? (hour % 12 == 0 ? 12 : hour % 12) : hour, of: twelve ? 12 : 24)
    turn(wheels.element(boundBy: 1), to: minute, of: 60)
    if twelve {
      let half = wheels.element(boundBy: 2), now = (half.value as? String ?? "").lowercased()
      if now.hasPrefix(hour < 12 ? "p" : "a") {
        half.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
          .withOffset(CGVector(dx: 0, dy: hour < 12 ? -32 : 32)).tap()
        rest(1)
      }
    }
    say("  turned to: \(wheels.allElementsBoundByIndex.map { "\($0.value ?? "-")" })")
  }

  /// A tap on the row below the chosen one moves the wheel by one; far away ones are flicked to.
  func turn(_ wheel: XCUIElement, to want: Int, of size: Int) {
    guard number(wheel) != want else { return }
    var tries = 0
    while let now = number(wheel), now != want, tries < 70 {
      let down = (want - now + size) % size <= size / 2
      wheel.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        .withOffset(CGVector(dx: 0, dy: down ? 32 : -32)).tap()
      tries += 1
    }
    if tries > 0 { say("  \(tries) taps to get to \(want)") }
  }

  func number(_ wheel: XCUIElement) -> Int? {
    Int(("\(wheel.value ?? "")").filter(\.isNumber))
  }

  @discardableResult
  func line(_ name: String) -> String {
    let below = find("remind-standing")
    let text = below.waitForExistence(timeout: 5) ? below.label : "(no line)"
    say("  line: \(text)")
    return text
  }

  func texts(of element: XCUIElement) -> String {
    element.descendants(matching: .any).allElementsBoundByIndex
      .flatMap { [$0.label, $0.value as? String ?? ""] }
      .filter { !$0.isEmpty }.joined(separator: " | ")
  }

  /// "3:07 pm", "15:07": as "15:07".
  func time(in text: String) -> String? {
    let pattern = try! NSRegularExpression(pattern: "(\\d{1,2}):(\\d{2})[\\s\\u{202F}\\u{00A0}]*([AaPp][Mm])?")
    let whole = text as NSString
    guard let m = pattern.firstMatch(in: text, range: NSRange(location: 0, length: whole.length)) else { return nil }
    var hour = Int(whole.substring(with: m.range(at: 1)))!
    if m.range(at: 3).location != NSNotFound {
      hour = hour % 12 + (whole.substring(with: m.range(at: 3)).lowercased() == "pm" ? 12 : 0)
    }
    return String(format: "%02d:%@", hour, whole.substring(with: m.range(at: 2)))
  }

  // MARK: Waiting for it

  func waitLocked(for title: String, at: Date, opens page: String) {
    picture("before locking")
    let press = NSSelectorFromString("pressLockButton")
    if XCUIDevice.shared.responds(to: press) { XCUIDevice.shared.perform(press) } else {
      say("  cannot lock, goes to the first page instead")
      XCUIDevice.shared.press(.home)
    }
    came(title, at: at, opens: page)
  }

  func waitAtHome(for title: String, at: Date, opens page: String) {
    XCUIDevice.shared.press(.home)
    came(title, at: at, opens: page)
  }

  func waitInFront(for title: String, at: Date) {
    came(title, at: at, opens: nil)
    rest(8)
    picture("the page after it came")
    line("after it came")
  }

  func came(_ title: String, at: Date, opens page: String?) {
    let left = at.timeIntervalSinceNow
    say("  waits \(Int(left)) s for \(title)")
    let it = phone.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", title)).firstMatch
    guard it.waitForExistence(timeout: max(left, 0) + 25) else {
      picture("did not come")
      say("  DID NOT COME")
      faults.append("\(title): did not come")
      return
    }
    say("  CAME \(String(format: "%.1f", -at.timeIntervalSinceNow)) s after the chosen minute began: \(it.label)")
    picture("it came")
    guard let page else { return }
    tap(it)
    let opened = app.descendants(matching: .any)
      .matching(NSPredicate(format: "identifier == %@ OR label == %@", page, page))
      .firstMatch.waitForExistence(timeout: 20)
    rest(2)
    picture("after tapping it")
    say(opened ? "  the tap opened \(page)" : "  the tap did not open \(page)")
    if !opened { faults.append("\(title): the tap did not open \(page)"); dump("after-the-tap") }
  }

  // MARK: The way there

  func signIn() {
    app.launch()
    guard find("login-email").waitForExistence(timeout: 90) else {
      picture("no sign-in"); dump("no-sign-in"); faults.append("no sign-in page"); return
    }
    tap(find("login-lang-zh"))
    type("boss@example.com", into: "login-email")
    type(ProcessInfo.processInfo.environment["DEMO_WORD"] ?? "", into: "login-password", hidden: true)
    tap(find("login-submit"))
    _ = find("home-pay-day").waitForExistence(timeout: 20)
    notNow(within: 15)
    picture("signed in")
  }

  /// Letter by letter, as somebody does: a whole word at once arrives with gaps.
  /// Then it looks whether all of it is there.
  func type(_ text: String, into id: String, hidden: Bool = false) {
    let field = find(id)
    _ = field.waitForExistence(timeout: 20)
    tap(field)
    _ = app.keyboards.firstMatch.waitForExistence(timeout: 5)
    rest(1)
    for _ in 1...4 {
      for letter in text { field.typeText(String(letter)) }
      rest(0.5)
      let now = field.value as? String ?? ""
      if hidden ? now.count == text.count : now == text { return }
      say("only \(now.count) of \(text.count) letters arrived in \(id), once more")
      field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: now.count))
      rest(1)
    }
  }

  /// iOS offers to keep the password, a moment after the sign-in.
  func notNow(within seconds: TimeInterval = 0) {
    let until = Date().addingTimeInterval(seconds)
    repeat {
      for place in [app, phone] {
        let no = place.buttons["Not Now"]
        if no.exists {
          tap(no)
          rest(1)
          say("no password kept")
          return
        }
      }
      if seconds > 0 { rest(0.5) }
    } while Date() < until
  }

  /// A tap in the middle of it. tap() itself ends the trial when something else
  /// seems to lie on top.
  func tap(_ element: XCUIElement) {
    guard element.exists else {
      say("nothing there to tap: \(element)")
      picture("nothing to tap")
      faults.append("nothing there to tap: \(element)")
      return
    }
    element.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
  }

  func openPayDaySettings() -> Bool {
    notNow()
    guard go("home-pay-day"), go("pay-day-settings") else { return false }
    reach(find("remind-switch"))
    picture("pay day settings")
    return true
  }

  func openClientPayments() -> Bool {
    notNow()
    guard go("home-payments") else { return false }
    reach(find("remind-switch"))
    picture("client payments")
    return true
  }

  func switchOn() {
    tap(find("remind-switch"))
    let allow = phone.alerts.buttons["Allow"]
    if allow.waitForExistence(timeout: 8) {
      picture("may it")
      tap(allow)
      say("allowed")
    } else {
      say("was not asked")
    }
    rest(2)
    line("switched on")
    reach(find("remind-time"))
    picture("switched on")
  }

  func go(_ id: String) -> Bool {
    let there = find(id)
    guard there.waitForExistence(timeout: 30) else {
      say("no \(id)"); picture("no \(id)"); dump("no-\(id)"); faults.append("no \(id)")
      return false
    }
    reach(there)
    if !there.isHittable { notNow() }
    tap(there)
    rest(2)
    return true
  }

  func all(_ start: String) -> XCUIElementQuery {
    app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", start))
  }

  func tapFirst(_ start: String) -> Bool {
    let first = all(start).firstMatch
    guard first.waitForExistence(timeout: 15) else {
      say("no \(start)"); picture("no \(start.dropLast())"); faults.append("no \(start)")
      return false
    }
    reach(first)
    tap(first)
    rest(2)
    return true
  }

  /// Scrolls until it stands clear of the edges.
  func reach(_ element: XCUIElement) {
    _ = element.waitForExistence(timeout: 10)
    for _ in 0..<14 {
      let height = app.frame.height, middle = element.frame.midY
      if middle > 130 && middle < height - 330 && element.isHittable { return }
      let up = middle >= height - 330
      // Not on the keyboard, while there is one.
      let low = app.keyboards.count > 0 ? 0.5 : 0.7
      let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: up ? low : low - 0.3))
      let to = app.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: up ? low - 0.2 : low - 0.1))
      let before = element.frame.midY
      from.press(forDuration: 0.05, thenDragTo: to)
      rest(0.6)
      if abs(element.frame.midY - before) < 2 { return }
    }
  }

  func tapOutside() {
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.1)).tap()
  }

  func find(_ id: String) -> XCUIElement {
    app.descendants(matching: .any).matching(identifier: id).firstMatch
  }

  func rest(_ seconds: TimeInterval) {
    Thread.sleep(forTimeInterval: seconds)
  }

  // MARK: What is kept

  func finish() {
    say(faults.isEmpty ? "RESULT: right" : "RESULT: \(faults.count) faults\n  " + faults.joined(separator: "\n  "))
    for fault in faults { XCTFail(fault) }
  }

  static let stamp: DateFormatter = {
    let f = DateFormatter()
    f.locale = Locale(identifier: "en_US_POSIX")
    f.dateFormat = "HH:mm:ss"
    return f
  }()

  func say(_ text: String) {
    keep(Self.stamp.string(from: Date()) + "  " + text + "\n", in: "report.txt")
    print("TRIAL \(text)")
  }

  func dump(_ name: String) {
    keep(app.debugDescription + "\n\n" + phone.debugDescription, in: "tree-\(name).txt")
  }

  func keep(_ text: String, in file: String) {
    let path = out + "/" + file
    if let handle = FileHandle(forWritingAtPath: path) {
      handle.seekToEndOfFile()
      handle.write(Data(text.utf8))
      handle.closeFile()
    } else {
      try? text.write(toFile: path, atomically: true, encoding: .utf8)
    }
  }

  func picture(_ name: String) {
    pictures += 1
    let shot = XCUIScreen.main.screenshot()
    let title = String(format: "%02d-", pictures) + name.replacingOccurrences(of: " ", with: "-")
    try? shot.pngRepresentation.write(to: URL(fileURLWithPath: "\(out)/\(title).png"))
    let kept = XCTAttachment(screenshot: shot)
    kept.name = title
    kept.lifetime = .keepAlways
    add(kept)
  }
}
