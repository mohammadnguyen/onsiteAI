import ObjectiveC
import XCTest

/// XCTest waits until every animation has ended before it does the next thing.
/// A person in a hurry does not. Switched off, it does not wait either.
enum Patience {
  nonisolated(unsafe) static var isOn = true

  /// Says what it found, as the names are not public and may change.
  static func install() -> String {
    guard let type = NSClassFromString("XCUIApplicationProcess") else { return "no such class" }
    var said: [String] = []

    let two = NSSelectorFromString("waitForQuiescenceIncludingAnimationsIdle:isPreEvent:")
    if let method = class_getInstanceMethod(type, two) {
      typealias Original = @convention(c) (AnyObject, Selector, Bool, Bool) -> Void
      let original = unsafeBitCast(method_getImplementation(method), to: Original.self)
      let block: @convention(block) (AnyObject, Bool, Bool) -> Void = { me, animations, before in
        if isOn { original(me, two, animations, before) }
      }
      method_setImplementation(method, imp_implementationWithBlock(block))
      said.append("can hurry (two)")
    }
    let one = NSSelectorFromString("waitForQuiescenceIncludingAnimationsIdle:")
    if let method = class_getInstanceMethod(type, one) {
      typealias Original = @convention(c) (AnyObject, Selector, Bool) -> Void
      let original = unsafeBitCast(method_getImplementation(method), to: Original.self)
      let block: @convention(block) (AnyObject, Bool) -> Void = { me, animations in
        if isOn { original(me, one, animations) }
      }
      method_setImplementation(method, imp_implementationWithBlock(block))
      said.append("can hurry (one)")
    }

    var count: UInt32 = 0
    if said.isEmpty, let list = class_copyMethodList(type, &count) {
      for i in 0..<Int(count) {
        let name = NSStringFromSelector(method_getName(list[i]))
        if name.lowercased().contains("quiescence") { said.append(name) }
      }
      free(list)
    }
    return said.joined(separator: ", ")
  }

  static func without(_ hurried: () -> Void) {
    isOn = false
    hurried()
    isOn = true
  }
}
