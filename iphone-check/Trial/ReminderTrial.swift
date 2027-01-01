import XCTest

/// Switches the reminder on, chooses a time in several ways, locks the phone and
/// waits. What the small field shows and what the line below it says must be the
/// same time each time, and the reminder has to come at that time.
@MainActor
final class ReminderTrial: Person {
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
}
