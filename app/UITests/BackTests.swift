import XCTest

/// Opens each kind of page and goes back, the way a person does. The app has to still be there after.
@MainActor final class BackTests: XCTestCase {
    private var app: XCUIApplication!
    override func setUp() async throws { continueAfterFailure = true }

    private func start(_ screen: String) { app = XCUIApplication(); app.launchArguments = ["-demo", screen]; app.launch(); sleep(2) }
    private func back(_ what: String) {
        let b = [app.buttons["BackButton"], app.navigationBars.buttons["Posts"], app.navigationBars.buttons["Back"], app.buttons["Posts"], app.buttons["Back"]].first { $0.exists }
        guard let b else { XCTFail("\(what): no back button\n\(app.debugDescription.prefix(5000))"); return }
        b.tap()
        sleep(3)
        XCTAssertEqual(app.state, .runningForeground, "\(what): the app closed")
        if app.state == .runningForeground { XCTAssertTrue(app.staticTexts["It was a good dAIy…"].waitForExistence(timeout: 5), "\(what): not back at the list") }
    }

    func testNewPostLeftEmpty() { start("posts"); app.buttons["New Post"].firstMatch.tap(); sleep(2); back("empty") }
    func testNewPostWithWords() { start("posts"); app.buttons["New Post"].firstMatch.tap(); sleep(2); app.typeText("Hello there"); sleep(1); back("words") }
    func testDraftWithPhotos() { start("posts"); app.staticTexts["Draft"].firstMatch.tap(); sleep(2); back("photos draft") }
    func testDraftWithClips() { start("clips"); back("clips draft") }
    func testPreviewThenBack() {
        start("clips"); app.buttons["Preview"].firstMatch.tap(); sleep(2)
        XCTAssertTrue(app.navigationBars["How It’ll Look"].waitForExistence(timeout: 5), "preview did not open")
        app.buttons["Mastodon"].firstMatch.tap(); app.buttons["Done"].firstMatch.tap(); sleep(2); back("after preview")
    }
    func testDescribeThenBack() { start("clips"); app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Recording, '")).firstMatch.tap(); sleep(2); app.buttons["Done"].firstMatch.tap(); sleep(2); back("after describing") }
    func testSettings() { start("posts"); app.buttons["Settings"].firstMatch.tap(); sleep(2); app.buttons["Done"].firstMatch.tap(); sleep(1); XCTAssertTrue(app.staticTexts["It was a good dAIy…"].exists) }
    func testPost() { start("post"); back("post") }
    func testPostFromTheList() { start("posts"); app.staticTexts["It was a good dAIy…"].firstMatch.tap(); sleep(2); back("list post") }
    func testPostWithClips() { start("clip"); back("clip post") }
    func testAfterPlayingAudio() { start("clip"); app.buttons["Play"].firstMatch.tap(); sleep(2); back("after audio") }
    func testAfterPlayingVideo() { start("clip"); app.buttons["Play Video, Sunset behind the R1T"].firstMatch.tap(); sleep(3); back("after video") }
    func testAfterTheRecorder() { start("record"); app.buttons["Cancel"].firstMatch.tap(); sleep(2); back("after recorder") }
}
