import XCTest

/// Does it come, at the chosen time: with the phone locked, with its page open,
/// and with the phone on its first page? And does a tap open the right page?
@MainActor
final class ReminderTrial: Person {
  func testReminder() {
    continueAfterFailure = true
    say("=== \(trial), iOS \(UIDevice.current.systemVersion), \(TimeZone.current.identifier); \(Patience.install())")
    signIn()
    guard openPayDaySettings() else { return finish() }
    switchOn()
    if let at = choose("phone locked", minutesAhead: 1.5, how: turnWheels) {
      waitLocked(for: "今天发工资", at: at, opens: "pay-list")
    }

    app.terminate()
    app.launch()
    guard openPayDaySettings() else { return finish() }
    line("after a new start")
    if let at = choose("page open", minutesAhead: 1.5, how: turnWheels) {
      waitInFront(for: "今天发工资", at: at)
    }

    app.terminate()
    app.launch()
    if openClientPayments() {
      switchOn()
      if let at = choose("client payments", minutesAhead: 1.5, how: turnWheels) {
        waitAtHome(for: "收款", at: at, opens: "要收的钱")
      }
    }
    finish()
  }
}
