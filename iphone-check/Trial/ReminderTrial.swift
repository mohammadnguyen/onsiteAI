import XCTest

/// Does it come, at the chosen time: with its page open, with the phone on its
/// first page, and with the phone locked? And does a tap open the right page?
/// One test each, so that one that stops does not stop the others.
@MainActor
final class ReminderTrial: Person {
  func testAPageOpen() {
    begin("page open")
    guard openPayDaySettings() else { return finish() }
    switchOn()
    line("at first")
    if let at = choose("page open", minutesAhead: 1.5, how: turnWheels) {
      waitInFront(for: "今天发工资", at: at)
    }
    finish()
  }

  func testBFirstPage() {
    begin("first page of the phone")
    guard openClientPayments() else { return finish() }
    switchOn()
    if let at = choose("client payments", minutesAhead: 1.5, how: turnWheels) {
      waitAtHome(for: "收款", at: at, opens: "要收的钱")
    }
    finish()
  }

  func testCLocked() {
    begin("locked")
    guard openPayDaySettings() else { return finish() }
    switchOn()
    if let at = choose("phone locked", minutesAhead: 1.5, how: turnWheels) {
      waitLocked(for: "今天发工资", at: at, opens: "pay-list")
    }
    finish()
  }

  func testDClosed() {
    begin("app closed")
    guard openPayDaySettings() else { return finish() }
    switchOn()
    if let at = choose("app closed", minutesAhead: 1.5, how: turnWheels) {
      waitClosed(for: "今天发工资", at: at, opens: "pay-list")
    }
    finish()
  }

  private func begin(_ what: String) {
    continueAfterFailure = true
    say("=== \(trial), \(what), iOS \(UIDevice.current.systemVersion), \(TimeZone.current.identifier); \(Patience.install())")
    if app.state != .notRunning { app.terminate() }
    signIn()
  }
}
