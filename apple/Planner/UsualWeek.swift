import SharedUI
import SwiftUI

/// One ingredient of the usual week: a tick for "at home", its name with a week's amount and the meals it's for,
/// then Add (puts it on the list for those meals) or "On the list".
struct UsualRow: View {
    var item: UsualItem
    var onHave: (Bool) -> Void
    var onAdd: () -> Void

    var body: some View {
        ListRowFrame {
            Button { onHave(!item.have) } label: {
                CheckBoxMark(isOn: item.have).frame(width: Target.minimum, height: Target.minimum).contentShape(Rectangle())
            }
            .buttonStyle(.pressable)
            .accessibilityLabel(item.have ? "\(item.name) is at home; take the tick back" : "\(item.name) is at home")
            VStack(alignment: .leading, spacing: Space.xxs) {
                Text(item.name)
                    .textRole(.callout)
                    .foregroundStyle(item.have ? ThemeColor.faint : ThemeColor.text)
                    .strikethrough(item.have, color: Theme.faint)
                Text("\(item.amount) a week · \(item.forMeals)").textRole(.footnote).foregroundStyle(ThemeColor.dim).lineLimit(2)
            }
            .padding(.vertical, Space.s)
            Spacer(minLength: Space.s)
            if item.onList {
                Chip("On the list", tone: .done)
            } else if !item.have {
                Button("Add", action: onAdd)
                    .buttonStyle(.secondary(fills: false))
                    .accessibilityLabel("Add \(item.name) to the list")
            }
        }
    }
}
