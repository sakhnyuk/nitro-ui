internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

final class HybridNavigationScreen: HybridNavigationScreenSpec {
  typealias AllowedChildrenType = any View

  let layoutNode = LayoutNode()
  weak var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []
  let viewController: any HybridViewControllerSpec
  var view: UIView { return viewController.viewController.view }

  override init() throws {
    viewController = try HybridViewController()
    try super.init()
    view.backgroundColor = .systemBackground
  }

  var onAndroidBackPress: (any Callback<(), Void>)? {
    get { nil }
    set {}
  }

  var androidBackTransition: (any Callback<AndroidBackTransitionInput, AndroidBackTransitionFrame>)? {
    get { nil }
    set {}
  }

  var headerShown = true {
    didSet {
      let controller = viewController.viewController
      guard let stack = controller.navigationController, stack.topViewController === controller else { return }
      stack.setNavigationBarHidden(!headerShown, animated: false)
      if stack.transitionCoordinator == nil, let delegate = stack.delegate as? NavigationControllerDelegate {
        delegate.updatePopGestures(in: stack)
      }
    }
  }

  var presentation: ScreenPresentation = .card

  var title: String? {
    get { return viewController.viewController.title }
    set { viewController.viewController.title = newValue }
  }

  var headerTintColor: Double? {
    didSet { needsHeaderTintUpdate = true }
  }

  /// The tint shown while this screen is on top of a stack, or `nil` for the system color.
  private(set) var headerTint: UIColor?
  private var needsHeaderTintUpdate = false

  var sharedElementId: String? {
    didSet {
      if #available(iOS 18, *), sharedElementId != oldValue {
        updatePreferredTransition()
      }
    }
  }

  var tabBarImage: TabBarImage? {
    didSet { needsTabBarIconUpdate = true }
  }

  var tabBarSFSymbol: String? {
    didSet { needsTabBarIconUpdate = true }
  }

  private var needsTabBarIconUpdate = false

  var tabBarBadge: String? {
    get { return viewController.viewController.tabBarItem.badgeValue }
    set { viewController.viewController.tabBarItem.badgeValue = newValue }
  }

  var sheetAllowedDetents: [Double]? {
    didSet { needsSheetUpdate = true }
  }

  var sheetInitialDetentIndex: Double? {
    didSet { needsSheetUpdate = true }
  }

  var sheetGrabberVisible: Bool? {
    didSet { needsSheetUpdate = true }
  }

  var sheetCornerRadius: Double? {
    didSet { needsSheetUpdate = true }
  }

  private var needsSheetUpdate = false

  func afterUpdate() throws {
    if needsHeaderTintUpdate {
      needsHeaderTintUpdate = false
      try updateHeaderTint()
    }
    if needsSheetUpdate {
      needsSheetUpdate = false
      try updateSheet()
    }
    if needsTabBarIconUpdate {
      needsTabBarIconUpdate = false
      try updateTabBarIcon()
    }
  }

  private func updateHeaderTint() throws {
    let controller = viewController.viewController
    if let headerTintColor {
      guard let rgba = UInt32(exactly: headerTintColor) else {
        throw RuntimeError("Invalid header tint color.")
      }
      headerTint = UIColor(rgba: rgba)
    } else {
      headerTint = nil
    }
    applyTitleColor(headerTint, to: controller.navigationItem)
    // The stack or split that shows the screen tints the back button for it.
    (parentReference as? HybridNavigationStack)?.headerTintChanged(in: controller)
    (parentReference as? HybridNavigationSplit)?.headerTintChanged(in: controller)
  }

  /// Colors the title and keeps the system bar: transparent at the scroll edge, the default background elsewhere.
  /// `nil` gives the bar back its own appearances.
  private func applyTitleColor(_ color: UIColor?, to item: UINavigationItem) {
    guard let color else {
      item.standardAppearance = nil
      item.compactAppearance = nil
      item.scrollEdgeAppearance = nil
      item.compactScrollEdgeAppearance = nil
      return
    }
    // Without a scroll edge appearance of its own, the item shows its standard appearance's background at the scroll edge too.
    let standard = UINavigationBarAppearance()
    let scrollEdge = UINavigationBarAppearance()
    scrollEdge.configureWithTransparentBackground()
    for appearance in [standard, scrollEdge] {
      appearance.titleTextAttributes = [.foregroundColor: color]
      appearance.largeTitleTextAttributes = [.foregroundColor: color]
    }
    item.standardAppearance = standard
    item.compactAppearance = standard
    item.scrollEdgeAppearance = scrollEdge
    item.compactScrollEdgeAppearance = scrollEdge
  }

  /// The sheet's heights, where an empty list means the system's default, like no list.
  private var sheetDetents: [Double]? {
    guard let detents = sheetAllowedDetents, detents.isEmpty == false else { return nil }
    return detents
  }

  private func updateSheet() throws {
    let detents = sheetDetents ?? [1]
    if detents != detents.sorted() {
      throw RuntimeError("sheetAllowedDetents must go from lowest to highest.")
    }
    if detents.contains(where: { $0 <= 0 || $0 > 1 }) {
      throw RuntimeError("sheetAllowedDetents heights must be above 0 and at most 1.")
    }
    if let index = sheetInitialDetentIndex, index != -1, detents.indices.contains(Int(index)) == false {
      throw RuntimeError("sheetInitialDetentIndex \(Int(index)) is out of range for \(detents.count) sheet heights.")
    }
    // A sheet that's already open picks up the change here. One that isn't gets it when the stack opens it.
    guard presentation == .modal, let sheet = viewController.viewController.navigationController?.sheetPresentationController else { return }
    sheet.animateChanges { applySheetOptions(to: sheet) }
  }

  /// Sets the sheet's heights, grabber and corners.
  func applySheetOptions(to sheet: UISheetPresentationController) {
    if let fractions = sheetDetents {
      var detents: [UISheetPresentationController.Detent] = []
      for (index, fraction) in fractions.enumerated() {
        detents.append(.custom(identifier: detentIdentifier(index)) { context in context.maximumDetentValue * fraction })
      }
      sheet.detents = detents
    } else {
      sheet.detents = [.large()]
    }
    sheet.prefersGrabberVisible = sheetGrabberVisible ?? false
    sheet.preferredCornerRadius = sheetCornerRadius.map { CGFloat($0) }
  }

  /// The height the sheet opens at.
  func initialSheetDetent() -> UISheetPresentationController.Detent.Identifier? {
    guard let fractions = sheetDetents else { return nil }
    let index = Int(sheetInitialDetentIndex ?? 0)
    return detentIdentifier(index == -1 ? fractions.count - 1 : index)
  }

  private func detentIdentifier(_ index: Int) -> UISheetPresentationController.Detent.Identifier {
    return UISheetPresentationController.Detent.Identifier("\(index)")
  }

  private func updateTabBarIcon() throws {
    let item: UITabBarItem = viewController.viewController.tabBarItem
    if let symbol = tabBarSFSymbol {
      guard let image = UIImage(systemName: symbol) else {
        throw RuntimeError("No SF Symbol named \"\(symbol)\" found.")
      }
      item.image = image
      return
    }
    switch tabBarImage {
    case .first(let image):
      item.image = image.uiImage
    case .second(let loader):
      try loadTabBarIcon(from: loader, into: item)
    case nil:
      item.image = nil
    }
  }

  private func loadTabBarIcon(from loader: any HybridImageLoaderSpec, into item: UITabBarItem) throws {
    let promise = try loader.loadImage()
    Task { @MainActor [weak self] in
      do {
        let image = try await promise.await()
        guard let self, self.isTabBarIcon(loader) else { return }
        item.image = image.uiImage
      } catch {
        UIErrorHandler.report(error)
      }
    }
  }

  // The icon can change while an earlier one is still loading, and that load must not replace it.
  private func isTabBarIcon(_ loader: any HybridImageLoaderSpec) -> Bool {
    guard tabBarSFSymbol == nil else { return false }
    switch tabBarImage {
    case .second(let current):
      return current === loader
    case .first, nil:
      return false
    }
  }

  @available(iOS 18, *)
  private func updatePreferredTransition() {
    let controller = viewController.viewController
    guard let id = sharedElementId else {
      controller.preferredTransition = nil
      return
    }

    let options = UIViewController.Transition.ZoomOptions()
    options.alignmentRectProvider = { context in
      guard let root = context.zoomedViewController.viewIfLoaded else { return nil }
      guard let target = NavigationSharedElementView.findElement(in: root, id: id) else { return nil }
      return target.convert(target.bounds, to: root)
    }
    controller.preferredTransition = .zoom(options: options) { context in
      guard let root = context.sourceViewController.viewIfLoaded else { return nil }
      return NavigationSharedElementView.findElement(in: root, id: id)
    }
  }

  func setFrame(frame: Frame) throws {
    // UIKit positions the screen root during transitions. The layout engine positions its children.
  }
}
