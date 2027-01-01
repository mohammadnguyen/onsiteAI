import XCTest

/// Goes through pay day and the client payments once, as in the steps for the
/// trial on a real phone, and keeps a picture of every page.
@MainActor
final class WalkTrial: Person {
  func testWalk() {
    continueAfterFailure = true
    say("iOS \(UIDevice.current.systemVersion)")
    signIn()
    scrollThrough("home")
    wages()
    app.terminate()
    app.launch()
    notNow()
    clients()
    finish()
  }

  private func wages() {
    guard go("home-pay-day") else { return }
    scrollThrough("pay day")
    expect(4, of: "pay:", "open at first")

    guard tapFirst("pay:") else { return }
    scrollThrough("one worker")
    save("one worker saved")
    expect(3, of: "pay:", "open after one")
    expect(1, of: "paid:", "paid after one")

    guard go("pay-all") else { return }
    scrollThrough("everybody")
    save("everybody saved")
    expect(1, of: "pay:", "open after everybody")
    expect(3, of: "paid:", "paid after everybody")

    // The one without a rate: the amount is typed.
    guard tapFirst("pay:") else { return }
    find("payment-amount").tap()
    find("payment-amount").typeText("1500")
    picture("typed an amount")
    save("typed amount saved")
    expect(0, of: "pay:", "open at the end")
    scrollThrough("all done")

    guard tapFirst("paid:") else { return }
    scrollThrough("one payment")
    guard go("take-back") else { return }
    picture("taking back")
    let answers = app.alerts.buttons.allElementsBoundByIndex
    say("the question's buttons: \(answers.map(\.label))")
    guard let sure = answers.last, answers.count > 1 else { faults.append("no question before taking back"); return }
    sure.tap()
    rest(3)
    picture("taken back")
    _ = go("site-log-back")
    expect(1, of: "pay:", "open after taking one back")
    if go("pay-day-past") { picture("past pay days") }
  }

  private func clients() {
    guard go("home-payments") else { return }
    scrollThrough("client payments")
    guard tapFirst("payment-ask:") else { return }
    scrollThrough("asked for")
    save("asked saved")
    guard tapFirst("payment:") else { return }
    scrollThrough("one client payment")
    guard tapFirst("payment-receive:") else { return }
    scrollThrough("received")
    save("received saved")
    scrollThrough("after it was received")
  }

  // MARK: Helpers

  private func all(_ start: String) -> XCUIElementQuery {
    app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", start))
  }

  private func tapFirst(_ start: String) -> Bool {
    let first = all(start).firstMatch
    guard first.waitForExistence(timeout: 15) else {
      say("no \(start)"); picture("no \(start.dropLast())"); faults.append("no \(start)")
      return false
    }
    reach(first)
    first.tap()
    rest(2)
    return true
  }

  private func expect(_ n: Int, of start: String, _ what: String) {
    let found = Set(all(start).allElementsBoundByIndex.map(\.identifier)).count
    say("\(what): \(found)\(found == n ? "" : "  FAULT, expected \(n)")")
    if found != n { faults.append("\(what): \(found), expected \(n)") }
  }

  private func save(_ name: String) {
    let button = find("payment-save")
    reach(button)
    say("button: \(button.label)")
    picture("before " + name)
    button.tap()
    rest(3)
    picture(name)
  }

  /// A picture of the page and of what is further down.
  private func scrollThrough(_ name: String) {
    rest(1)
    picture(name)
    for part in 2...4 {
      let before = XCUIScreen.main.screenshot().pngRepresentation.count
      app.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: 0.75))
        .press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: 0.25)))
      rest(1.2)
      let shot = XCUIScreen.main.screenshot().pngRepresentation.count
      if abs(shot - before) < 400 { break }
      picture("\(name) \(part)")
    }
    for _ in 0..<4 {
      app.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: 0.3))
        .press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: 0.8)))
    }
    rest(0.6)
  }
}
