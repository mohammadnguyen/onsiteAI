import XCTest

/// Chooses a time in the ways somebody does, with patience and in a hurry. What
/// the small field shows and what the line below it says must be the same time,
/// and at the end the reminder has to come when the field says.
@MainActor
final class PickerTrial: Person {
  func testPicker() {
    continueAfterFailure = true
    say("=== \(trial), iOS \(UIDevice.current.systemVersion), \(TimeZone.current.identifier); \(Patience.install())")
    signIn()
    guard openPayDaySettings() else { return finish() }
    switchOn()

    var apart = 0, tries = 0
    @MainActor func compare(_ name: String, _ minutesAhead: Int, _ how: @MainActor (Int, Int) -> Void) {
      guard choose(name, minutesAhead: Double(minutesAhead), how: how) != nil else { return }
      tries += 1
      if shown != said { apart += 1 }
    }
    compare("with patience", 20, turnWheels)
    for n in 1...4 { compare("closed right after the last turn \(n)", 20 + 3 * n, turnAndCloseAtOnce) }
    for n in 1...3 { compare("closed while the wheel turns \(n)", 30 + 3 * n, flickAndClose) }
    compare("typed with the number keys", 25, typeDigits)
    say("field and line apart: \(apart) of \(tries)")

    // In a hurry, and the phone locked: does it come when the field says?
    for n in 1...4 {
      _ = choose("in a hurry \(n)", minutesAhead: 1.25, fromMinute: 2, how: hurry)
      if shown != said { break }
    }
    if let at = today(at: shown), at.timeIntervalSinceNow > 3 {
      waitLocked(for: "今天发工资", at: at, opens: "pay-list")
    } else {
      say("nothing to wait for, the field shows \(shown ?? "?")")
      faults.append("in a hurry: the field shows no time ahead")
    }
    finish()
  }
}
