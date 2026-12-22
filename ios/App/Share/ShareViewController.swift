import UIKit
import UniformTypeIdentifiers

/// "Cestovník" in the share menu of Photos: copies the chosen photos into the
/// inbox shared with the app and says so. Making a place from them happens in
/// the app. Photos are copied file by file, never loaded into memory (iOS
/// allows an extension very little of it).
@objc(ShareViewController)
final class ShareViewController: UIViewController {
    private let czech = Locale.preferredLanguages.first?.hasPrefix("cs") ?? false
    private let icon = UIImageView()
    private let spinner = UIActivityIndicatorView(style: .large)
    private let titleLabel = UILabel()
    private let textLabel = UILabel()
    private var closed = false
    private let button = UIButton(type: .system)

    private func text(_ cs: String, _ en: String) -> String { czech ? cs : en }

    override func viewDidLoad() {
        super.viewDidLoad()
        isModalInPresentation = true // no swiping away while copying
        view.backgroundColor = .systemBackground

        icon.contentMode = .scaleAspectFit
        icon.preferredSymbolConfiguration = UIImage.SymbolConfiguration(pointSize: 52)
        icon.isHidden = true
        titleLabel.font = .preferredFont(forTextStyle: .title2)
        textLabel.font = .preferredFont(forTextStyle: .body)
        textLabel.textColor = .secondaryLabel
        for label in [titleLabel, textLabel] {
            label.numberOfLines = 0
            label.textAlignment = .center
            label.adjustsFontForContentSizeCategory = true
        }
        setButton(text("Zrušit", "Cancel"), .gray())
        button.addAction(UIAction { [weak self] _ in self?.close() }, for: .touchUpInside)

        let stack = UIStackView(arrangedSubviews: [icon, spinner, titleLabel, textLabel, button])
        stack.axis = .vertical
        stack.alignment = .center
        stack.spacing = 16
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerYAnchor.constraint(equalTo: view.safeAreaLayoutGuide.centerYAnchor),
            stack.leadingAnchor.constraint(equalTo: view.layoutMarginsGuide.leadingAnchor, constant: 16),
            stack.trailingAnchor.constraint(equalTo: view.layoutMarginsGuide.trailingAnchor, constant: -16)
        ])
        start()
    }

    private func setButton(_ title: String, _ style: UIButton.Configuration) {
        var style = style
        style.title = title
        style.buttonSize = .large
        button.configuration = style
    }

    /// Done, or cancelled half way: photos already copied stay in the inbox.
    private func close() {
        closed = true
        extensionContext?.completeRequest(returningItems: nil)
    }

    private func start() {
        guard SharedInbox.folder != nil else { // signed without the app group
            finish(saved: 0, total: 0)
            textLabel.text = text("V této verzi sdílení nefunguje. Přidej fotky přímo v Cestovníku.",
                                  "Sharing doesn't work in this version. Add the photos in Cestovník itself.")
            return
        }
        spinner.startAnimating()
        let items = extensionContext?.inputItems as? [NSExtensionItem] ?? []
        let photos = items.flatMap { $0.attachments ?? [] }.compactMap { provider in
            StillImage.type(among: provider.registeredTypeIdentifiers).map { (provider, $0) }
        }
        SharedInbox.removeUnfinished()
        save(photos[...], total: photos.count, saved: 0)
    }

    private func save(_ photos: ArraySlice<(NSItemProvider, UTType)>, total: Int, saved: Int) {
        if closed { return }
        guard let (provider, type) = photos.first else {
            finish(saved: saved, total: total)
            return
        }
        titleLabel.text = text("Ukládám fotky…", "Saving photos…") + " \(total - photos.count + 1) / \(total)"
        provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, _ in
            var ok = false
            if let url {
                // the file is gone once this closure returns
                ok = (try? SharedInbox.add(url, type: type, name: provider.suggestedName)) != nil
            }
            DispatchQueue.main.async {
                self.save(photos.dropFirst(), total: total, saved: saved + (ok ? 1 : 0))
            }
        }
    }

    private func finish(saved: Int, total: Int) {
        spinner.stopAnimating()
        isModalInPresentation = false
        setButton(text("Hotovo", "Done"), .filled())
        icon.isHidden = false
        let allSaved = saved > 0 && saved == total
        icon.image = UIImage(systemName: allSaved ? "checkmark.circle.fill" : "exclamationmark.triangle.fill")
        icon.tintColor = allSaved ? .systemGreen : .systemOrange
        if saved == 0 {
            titleLabel.text = text("Fotky se nepodařilo uložit", "The photos could not be saved")
            textLabel.text = text("Zkontroluj volné místo v telefonu a zkus to znovu.", "Check the free space on your phone and try again.")
        } else {
            titleLabel.text = allSaved ? text("Připraveno v Cestovníku", "Ready in Cestovník")
                : text("Uloženo \(saved) z \(total)", "Saved \(saved) of \(total)")
            textLabel.text = text("Otevři Cestovník a přidej je k místu.", "Open Cestovník to add them to a place.")
        }
    }
}
