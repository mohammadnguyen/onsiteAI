import XCTest

/// A reminder comes while an expense is being saved over a bad connection, and
/// is tapped. Its page has to stay, and the expense sheet has to be gone after.
@MainActor
final class StuckTrial: Person {
  func testTapWhileSaving() {
    continueAfterFailure = true
    say("=== \(trial), iOS \(UIDevice.current.systemVersion); \(Patience.install())")
    signIn()
    guard openPayDaySettings() else { return finish() }
    switchOn()
    guard let at = choose("with patience", minutesAhead: 2, how: turnWheels) else { return finish() }

    app.terminate()
    app.launch()
    guard go("home-capture-entry") else { return finish() }
    let text = find("capture-textarea")
    type("$12 screws", into: "capture-textarea")
    rest(2)
    // A tap beside the field puts the keyboard away.
    point(text.frame.midX, text.frame.minY - 14).tap()
    rest(1)
    guard tapFirst("job-chip-") else { return finish() }
    picture("the sheet")
    FileManager.default.createFile(atPath: out + "/slow", contents: Data())
    let submit = find("capture-submit")
    reach(submit)
    let button = submit.frame
    rest(max(0, at.timeIntervalSinceNow - 4))
    Patience.without {
      point(button.midX, button.midY).tap()
    }
    let sent = Date()
    say("saving, \(String(format: "%.1f", at.timeIntervalSinceNow)) s before the reminder")
    let it = phone.descendants(matching: .any)
      .matching(NSPredicate(format: "label CONTAINS %@", "今天发工资")).firstMatch
    guard it.waitForExistence(timeout: 20) else {
      faults.append("the reminder did not come"); picture("did not come"); return finish()
    }
    picture("it came while saving")
    Patience.without { tap(it) }
    say("tapped \(String(format: "%.1f", -sent.timeIntervalSinceNow)) s after saving began")
    let opened = find("pay-list").waitForExistence(timeout: 6)
    picture("its page")
    say(opened ? "the page opened" : "the page did not open")
    rest(max(0, 17 + sent.timeIntervalSinceNow))
    picture("after the expense was saved")
    let stayed = find("pay-list").exists
    say(stayed ? "the page stayed" : "FAULT: the page went away by itself")
    if !stayed { faults.append("the page went away by itself") }

    if stayed {
      tap(find("site-log-back"))
    } else if find("capture-back").exists {
      tap(find("capture-back"))
    }
    rest(4)
    picture("after going back")
    let sheetGone = !find("capture-submit").exists
    say(sheetGone ? "the sheet is gone" : "FAULT: the sheet cannot be closed")
    if !sheetGone { faults.append("the sheet cannot be closed") }
    say("on Home: \(find("home-pay-day").exists)")
    try? FileManager.default.removeItem(atPath: out + "/slow")
    finish()
  }

  private func point(_ x: CGFloat, _ y: CGFloat) -> XCUICoordinate {
    app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: x, dy: y))
  }
}
