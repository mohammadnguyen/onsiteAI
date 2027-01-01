import UIKit
import XCTest

/// Somebody with the app in hand: switches the reminder on, chooses a time in
/// several ways, locks the phone and waits. What the small field shows and what
/// the line below it says must be the same time each time, and the reminder has
/// to come at that time.
@MainActor
final class ReminderTrial: XCTestCase {
  private lazy var app = XCUIApplication(bundleIdentifier: "com.forey.app")
  private lazy var phone = XCUIApplication(bundleIdentifier: "com.apple.springboard")
  private let out = ProcessInfo.processInfo.environment["OUT"] ?? NSTemporaryDirectory()
  private var pictures = 0
  private var faults: [String] = []

  func testReminder() {
    continueAfterFailure = true
    say("iOS \(UIDevice.current.systemVersion), \(TimeZone.current.identifier); \(Patience.install())")
    signIn()
    guard openPayDaySettings() else { return finish() }
    switchOn()

    // 1. As one does it: turn the wheels, look, close. Then the phone is locked.
    if let at = choose("with patience", minutesAhead: 2, how: turnWheels) {
      waitLocked(for: "今天发工资", at: at, opens: "pay-list")
    }

    // 2. Ways to choose a time, compared with what the app made of it.
    app.terminate()
    app.launch()
    guard openPayDaySettings() else { return finish() }
    line("after a new start")
    _ = choose("closed right after the last turn", minutesAhead: 12, how: turnAndCloseAtOnce)
    _ = choose("closed while the wheel turns", minutesAhead: 20, how: flickAndClose)
    _ = choose("typed with the number keys", minutesAhead: 30, how: typeDigits)

    // 3. The page stays open when it comes.
    if let at = choose("with patience, app open", minutesAhead: 2, how: turnWheels) {
      waitInFront(for: "今天发工资", at: at)
    }

    // 4. Client payments, with the phone on its first page.
    app.terminate()
    app.launch()
    if openClientPayments() {
      switchOn()
      if let at = choose("client payments", minutesAhead: 2, how: turnWheels) {
        waitAtHome(for: "收款", at: at, opens: "要收的钱")
      }
    }
    finish()
  }

  // MARK: The ways

  private func turnWheels(_ hour: Int, _ minute: Int) {
    setWheels(hour, minute)
    rest(2)
    picture("wheels")
    tapOutside()
  }

  private func turnAndCloseAtOnce(_ hour: Int, _ minute: Int) {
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

  private func flickAndClose(_ hour: Int, _ minute: Int) {
    setWheels(hour, minute)
    rest(2)
    let middle = app.pickerWheels.element(boundBy: 1).coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
    Patience.without {
      middle.press(forDuration: 0.02, thenDragTo: middle.withOffset(CGVector(dx: 0, dy: -90)), withVelocity: .fast, thenHoldForDuration: 0)
      tapOutside()
    }
  }

  private func typeDigits(_ hour: Int, _ minute: Int) {
    app.pickerWheels.element(boundBy: 0).coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    rest(1)
    picture("number keys")
    if app.keyboards.count == 0 { say("  no number keys") }
    let of12 = hour % 12 == 0 ? 12 : hour % 12
    for digit in String(format: "%02d%02d", of12, minute) {
      let key = app.keys[String(digit)]
      if key.exists { key.tap() } else { say("  no key \(digit)") }
    }
    rest(1)
    picture("typed")
    tapOutside()
  }

  // MARK: The field and the line

  /// Opens the small window, lets "how" choose, and compares. Nil: no such time today.
  private func choose(_ name: String, minutesAhead: Int, how: @MainActor (Int, Int) -> Void) -> Date? {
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

  private func setWheels(_ hour: Int, _ minute: Int) {
    let wheels = app.pickerWheels
    say("  wheels: \(wheels.allElementsBoundByIndex.map { "\($0.value ?? "-")" })")
    let twelve = wheels.count > 2
    turn(wheels.element(boundBy: 0), to: twelve ? (hour % 12 == 0 ? 12 : hour % 12) : hour, of: twelve ? 12 : 24, as: "%d")
    turn(wheels.element(boundBy: 1), to: minute, of: 60, as: "%02d")
    if twelve {
      let half = wheels.element(boundBy: 2), now = (half.value as? String ?? "").lowercased()
      if now.hasPrefix(hour < 12 ? "p" : "a") { half.swipe(up: hour >= 12) }
    }
    say("  turned to: \(wheels.allElementsBoundByIndex.map { "\($0.value ?? "-")" })")
  }

  /// A tap on the row below the chosen one moves the wheel by one; far away ones are flicked to.
  private func turn(_ wheel: XCUIElement, to want: Int, of size: Int, as format: String) {
    guard number(wheel) != want else { return }
    wheel.adjust(toPickerWheelValue: String(format: format, want))
    var tries = 0
    while let now = number(wheel), now != want, tries < 70 {
      let down = (want - now + size) % size <= size / 2
      wheel.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        .withOffset(CGVector(dx: 0, dy: down ? 32 : -32)).tap()
      tries += 1
    }
    if tries > 0 { say("  \(tries) taps to get to \(want)") }
  }

  private func number(_ wheel: XCUIElement) -> Int? {
    Int(("\(wheel.value ?? "")").filter(\.isNumber))
  }

  @discardableResult
  private func line(_ name: String) -> String {
    let below = find("remind-standing")
    let text = below.waitForExistence(timeout: 5) ? below.label : "(no line)"
    say("  line: \(text)")
    return text
  }

  private func texts(of element: XCUIElement) -> String {
    element.descendants(matching: .any).allElementsBoundByIndex
      .flatMap { [$0.label, $0.value as? String ?? ""] }
      .filter { !$0.isEmpty }.joined(separator: " | ")
  }

  /// "3:07 pm", "15:07": as "15:07".
  private func time(in text: String) -> String? {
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

  private func waitLocked(for title: String, at: Date, opens page: String) {
    picture("before locking")
    let press = NSSelectorFromString("pressLockButton")
    if XCUIDevice.shared.responds(to: press) { XCUIDevice.shared.perform(press) } else {
      say("  cannot lock, goes to the first page instead")
      XCUIDevice.shared.press(.home)
    }
    came(title, at: at, opens: page)
  }

  private func waitAtHome(for title: String, at: Date, opens page: String) {
    XCUIDevice.shared.press(.home)
    came(title, at: at, opens: page)
  }

  private func waitInFront(for title: String, at: Date) {
    came(title, at: at, opens: nil)
    rest(8)
    picture("the page after it came")
    line("after it came")
  }

  private func came(_ title: String, at: Date, opens page: String?) {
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
    it.tap()
    let opened = app.descendants(matching: .any)
      .matching(NSPredicate(format: "identifier == %@ OR label == %@", page, page))
      .firstMatch.waitForExistence(timeout: 20)
    rest(2)
    picture("after tapping it")
    say(opened ? "  the tap opened \(page)" : "  the tap did not open \(page)")
    if !opened { faults.append("\(title): the tap did not open \(page)"); dump("after-the-tap") }
  }

  // MARK: The way there

  private func signIn() {
    app.launch()
    guard find("login-email").waitForExistence(timeout: 90) else {
      picture("no sign-in"); dump("no-sign-in"); faults.append("no sign-in page"); return
    }
    find("login-lang-zh").tap()
    find("login-email").tap()
    find("login-email").typeText("boss@example.com")
    find("login-password").tap()
    find("login-password").typeText((ProcessInfo.processInfo.environment["DEMO_WORD"] ?? "") + "\n")
    find("login-submit").tap()
    if !find("home-pay-day").waitForExistence(timeout: 20) { notNow() }
    picture("signed in")
  }

  /// iOS offers to keep the password.
  private func notNow() {
    for place in [app, phone] {
      let no = place.buttons["Not Now"]
      if no.exists { no.tap(); say("no password kept"); return }
    }
  }

  private func openPayDaySettings() -> Bool {
    notNow()
    guard go("home-pay-day"), go("pay-day-settings") else { return false }
    reach(find("remind-switch"))
    picture("pay day settings")
    return true
  }

  private func openClientPayments() -> Bool {
    notNow()
    guard go("home-payments") else { return false }
    reach(find("remind-switch"))
    picture("client payments")
    return true
  }

  private func switchOn() {
    find("remind-switch").tap()
    let allow = phone.alerts.buttons["Allow"]
    if allow.waitForExistence(timeout: 8) {
      picture("may it")
      allow.tap()
      say("allowed")
    } else {
      say("was not asked")
    }
    rest(2)
    line("switched on")
    reach(find("remind-time"))
    picture("switched on")
  }

  private func go(_ id: String) -> Bool {
    let there = find(id)
    guard there.waitForExistence(timeout: 30) else {
      say("no \(id)"); picture("no \(id)"); dump("no-\(id)"); faults.append("no \(id)")
      return false
    }
    reach(there)
    there.tap()
    rest(2)
    return true
  }

  /// Scrolls until it stands clear of the edges.
  private func reach(_ element: XCUIElement) {
    _ = element.waitForExistence(timeout: 10)
    for _ in 0..<14 {
      let height = app.frame.height, middle = element.frame.midY
      if middle > 130 && middle < height - 330 && element.isHittable { return }
      let up = middle >= height - 330
      let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: up ? 0.7 : 0.4))
      let to = app.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: up ? 0.5 : 0.6))
      let before = element.frame.midY
      from.press(forDuration: 0.05, thenDragTo: to)
      rest(0.6)
      if abs(element.frame.midY - before) < 2 { return }
    }
  }

  private func tapOutside() {
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.1)).tap()
  }

  private func find(_ id: String) -> XCUIElement {
    app.descendants(matching: .any).matching(identifier: id).firstMatch
  }

  private func rest(_ seconds: TimeInterval) {
    Thread.sleep(forTimeInterval: seconds)
  }

  // MARK: What is kept

  private func finish() {
    say(faults.isEmpty ? "RESULT: right" : "RESULT: \(faults.count) faults\n  " + faults.joined(separator: "\n  "))
    for fault in faults { XCTFail(fault) }
  }

  private static let stamp: DateFormatter = {
    let f = DateFormatter()
    f.locale = Locale(identifier: "en_US_POSIX")
    f.dateFormat = "HH:mm:ss"
    return f
  }()

  private func say(_ text: String) {
    keep(Self.stamp.string(from: Date()) + "  " + text + "\n", in: "report.txt")
    print("TRIAL \(text)")
  }

  private func dump(_ name: String) {
    keep(app.debugDescription + "\n\n" + phone.debugDescription, in: "tree-\(name).txt")
  }

  private func keep(_ text: String, in file: String) {
    let path = out + "/" + file
    if let handle = FileHandle(forWritingAtPath: path) {
      handle.seekToEndOfFile()
      handle.write(Data(text.utf8))
      handle.closeFile()
    } else {
      try? text.write(toFile: path, atomically: true, encoding: .utf8)
    }
  }

  private func picture(_ name: String) {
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

extension XCUIElement {
  fileprivate func swipe(up: Bool) {
    if up { swipeUp(velocity: .slow) } else { swipeDown(velocity: .slow) }
  }
}
