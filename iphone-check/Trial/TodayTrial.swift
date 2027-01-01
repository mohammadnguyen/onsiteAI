import XCTest

/// A field without a day yet: its calendar opens with today marked. Does a tap
/// on today choose it?
@MainActor
final class TodayTrial: Person {
  func testToday() {
    continueAfterFailure = true
    say("=== \(trial), iOS \(UIDevice.current.systemVersion)")
    signIn()
    notNow()
    guard openForm() else { return finish() }
    let value = find("due-date-value")
    say("before: \(value.label)")
    guard go("due-date-pick") else { return finish() }
    picture("calendar open")
    dump("calendar")

    let empty = value.label
    guard let today = cell(for: Date()) else { faults.append("today is not in the calendar"); return finish() }
    say("taps \(today.label) at \(today.frame)")
    tap(today)
    rest(2)
    picture("after a tap on today")
    say("after a tap on today: \(value.label)")
    if value.label == empty {
      say("iOS says nothing of a tap on the marked day")
      let button = find("due-date-today")
      if button.exists {
        tap(button)
        rest(2)
        picture("today by its button")
        say("after the button: \(value.label)")
        if app.datePickers.firstMatch.exists { faults.append("the calendar stayed open") }
      }
    }
    if value.label == empty { say("FAULT: today cannot be chosen"); faults.append("today cannot be chosen") }

    // Another day, to see that the calendar works at all.
    if !app.datePickers.firstMatch.exists { _ = go("due-date-pick") }
    let other = Calendar.current.date(byAdding: .day, value: 1, to: Date())!
    if let tomorrow = cell(for: other) {
      tap(tomorrow)
      rest(2)
      say("after a tap on tomorrow: \(value.label)")
      picture("after a tap on tomorrow")
    }

    // Twice, with a heavy thumb: the second tap changes nothing any more.
    guard value.label != empty, go("due-date-pick") else { return finish() }
    picture("open with a day")
    twice("due-date-clear")
    say("Clear, tapped twice: \(value.label)")
    picture("cleared with two taps")
    if value.label != empty { faults.append("two taps on Clear leave \(value.label)") }
    if app.datePickers.firstMatch.exists { say("the calendar is still open") } else { _ = go("due-date-pick") }
    twice("due-date-today")
    say("Today, tapped twice: \(value.label)")
    picture("today with two taps")
    if value.label == empty { faults.append("two taps on Today leave the field empty") }

    // The largest text there is.
    app.terminate()
    app.launchArguments = ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
    app.launch()
    notNow()
    guard openForm(), go("due-date-pick") else { return finish() }
    reach(find("due-date-pick"))
    picture("largest text")
    let button = find("due-date-today"), page = app.frame
    say("largest text: value \(find("due-date-value").frame), pick \(find("due-date-pick").frame), today \(button.frame), page \(page.width) wide")
    if !button.exists || button.frame.maxX > page.width { faults.append("largest text: Today is not wholly on the page") }
    finish()
  }

  private func openForm() -> Bool {
    go("home-payments") && tapFirst("payment:") && go("payment-job") && go("plan-add")
  }

  private func twice(_ id: String) {
    let button = find(id)
    guard button.waitForExistence(timeout: 5) else { faults.append("no \(id)"); return }
    say("\(id) stands at \(button.frame)")
    button.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).doubleTap()
    rest(2)
  }

  /// The day in the calendar, by the words a screen reader says.
  private func cell(for day: Date) -> XCUIElement? {
    let words = DateFormatter()
    words.locale = Locale(identifier: "en_US")
    for format in ["EEEE, MMMM d", "EEEE d MMMM", "MMMM d", "d MMMM"] {
      words.dateFormat = format
      let found = app.datePickers.descendants(matching: .any)
        .matching(NSPredicate(format: "label CONTAINS %@", words.string(from: day))).firstMatch
      if found.exists { return found }
    }
    words.dateFormat = "d"
    let found = app.datePickers.staticTexts[words.string(from: day)].firstMatch
    return found.exists ? found : nil
  }
}
