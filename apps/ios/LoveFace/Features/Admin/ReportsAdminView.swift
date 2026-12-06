import SwiftUI

/// Вкладка «Жалобы» в админке: список, фильтры, разбор с помощником-нейросетью.
struct ReportsAdminView: View {
    @Bindable private var liveStore = LocalStore.shared
    @State private var filter: Report.Status? = nil
    @State private var selected: Report?

    private var store: LocalStore { .shared }

    private var items: [Report] {
        filter == nil ? store.reports : store.reports.filter { $0.status == filter }
    }

    var body: some View {
        List {
            Section {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: Theme.Spacing.xs) {
                        chip(nil, "Все (\(store.reports.count))")
                        ForEach(Report.Status.allCases) { status in
                            let count = store.reports.filter { $0.status == status }.count
                            chip(status, "\(status.title) (\(count))")
                        }
                    }
                    .padding(.vertical, 2)
                }
                .listRowInsets(EdgeInsets())
                .listRowBackground(Color.clear)
            }

            if store.reports.isEmpty {
                Section {
                    VStack(spacing: Theme.Spacing.xs) {
                        Image(systemName: "checkmark.shield")
                            .font(.system(size: 30))
                            .foregroundStyle(Theme.Color.success)
                        Text("Жалоб пока нет").font(Theme.Font.bodyStrong)
                        Text("Когда кто-то пожалуется на анкету или в чате, жалоба появится здесь.")
                            .font(Theme.Font.caption2)
                            .foregroundStyle(Theme.Color.textSecondary)
                            .multilineTextAlignment(.center)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, Theme.Spacing.lg)
                    .listRowBackground(Theme.Color.surface)
                }
            } else {
                Section {
                    ForEach(items) { report in
                        Button { selected = report } label: { row(report) }
                            .buttonStyle(.plain)
                    }
                } footer: {
                    Text("Жалобы приходят с устройств пользователей. Разбор — только у вас.")
                        .font(Theme.Font.caption2)
                }
            }

            Section {
                Toggle(isOn: Binding(
                    get: { !AdminSettings.aiToken.isEmpty },
                    set: { _ in }
                )) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Помощник-нейросеть")
                        Text(AdminSettings.aiToken.isEmpty
                             ? "Ключ не задан — работает встроенный разбор"
                             : "\(AdminSettings.aiProvider) · \(AdminSettings.aiModel)")
                            .font(Theme.Font.caption2)
                            .foregroundStyle(Theme.Color.textSecondary)
                    }
                }
                .disabled(true)
                NavigationLink {
                    AIAssistantSettingsView()
                } label: {
                    Label("Настроить нейросеть", systemImage: "brain")
                }
            } header: {
                Text("Разбор")
            } footer: {
                Text("С ключом API помощник читает жалобу и предлагает решение. Без ключа работает встроенный советник — он всегда под рукой.")
                    .font(Theme.Font.caption2)
            }
        }
        .scrollContentBackground(.hidden)
        .background(Theme.Color.background.ignoresSafeArea())
        .navigationTitle("Жалобы")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Text("\(store.reports.count) всего")
                    .font(Theme.Font.caption2)
                    .foregroundStyle(Theme.Color.textSecondary)
            }
        }
        .sheet(item: $selected) { report in
            ReportDetailView(reportID: report.id) { selected = nil }
        }
    }

    private func chip(_ status: Report.Status?, _ title: String) -> some View {
        let active = filter == status
        return Button {
            filter = status
        } label: {
            Text(title)
                .font(Theme.Font.captionBold)
                .foregroundStyle(active ? .white : Theme.Color.textSecondary)
                .padding(.horizontal, Theme.Spacing.sm)
                .padding(.vertical, 7)
                .background(Capsule().fill(active ? Theme.Color.accent : Theme.Color.surfaceElevated))
        }
        .buttonStyle(.plain)
    }

    private func row(_ report: Report) -> some View {
        HStack(spacing: Theme.Spacing.sm) {
            AvatarView(photoID: report.personPhotoID, name: report.personName, size: 44)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text(report.personName).font(Theme.Font.bodyStrong).foregroundStyle(Theme.Color.textPrimary)
                    Text(report.status.title)
                        .font(Theme.Font.caption2)
                        .foregroundStyle(statusColor(report.status))
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(Capsule().fill(statusColor(report.status).opacity(0.15)))
                }
                Text(report.category).font(Theme.Font.caption).foregroundStyle(Theme.Color.accentSoft)
                if !report.details.isEmpty {
                    Text(report.details)
                        .font(Theme.Font.caption2)
                        .foregroundStyle(Theme.Color.textSecondary)
                        .lineLimit(2)
                }
                Text(report.createdAt.formatted(date: .abbreviated, time: .shortened))
                    .font(Theme.Font.caption2)
                    .foregroundStyle(Theme.Color.textSecondary.opacity(0.8))
            }
            Spacer()
        }
        .padding(.vertical, 4)
        .listRowBackground(Theme.Color.surface)
    }

    func statusColor(_ status: Report.Status) -> Color {
        switch status {
        case .new: return Theme.Color.warning
        case .inReview: return Theme.Color.star
        case .resolved: return Theme.Color.success
        case .rejected: return Theme.Color.textSecondary
        }
    }
}

// MARK: - Разбор одной жалобы

struct ReportDetailView: View {
    let reportID: String
    var onClose: () -> Void

    @Environment(\.dismiss) private var dismiss

    @State private var note = ""
    @State private var statusFlash: String?
    @State private var decision: AIReportAdvisor.Suggestion?
    @State private var aiError: String?
    @State private var isThinking = false
    @FocusState private var noteFocused: Bool

    private var store: LocalStore { .shared }
    private var report: Report? { store.reports.first { $0.id == reportID } }

    var body: some View {
        NavigationStack {
            ScrollView {
                if let report {
                    VStack(alignment: .leading, spacing: Theme.Spacing.md) {
                        header(report)
                        detailsCard(report)
                        if !report.context.isEmpty { contextCard(report) }
                        aiCard(report)
                        decisionCard(report)
                        noteCard(report)
                        actionsCard(report)
                    }
                    .padding(Theme.Spacing.md)
                    .padding(.bottom, Theme.Spacing.xl)
                } else {
                    EmptyStateView(symbol: "checkmark.shield", title: "Жалоба удалена", message: "Вернитесь к списку.")
                }
            }
            .background(Theme.Color.background.ignoresSafeArea())
            .dismissKeyboardOnTap()
            .scrollDismissesKeyboard(.interactively)
            .overlay(alignment: .bottom) {
                if let statusFlash {
                    Text(statusFlash)
                        .font(Theme.Font.captionBold)
                        .foregroundStyle(.white)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 9)
                        .background(Capsule().fill(Theme.Color.accent))
                        .padding(.bottom, Theme.Spacing.lg)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                        .task {
                            try? await Task.sleep(nanoseconds: 1_800_000_000)
                            withAnimation { self.statusFlash = nil }
                        }
                }
            }
            .navigationTitle("Жалоба")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Закрыть") { dismiss(); onClose() }
                }
            }
        }
        .preferredColorScheme(.dark)
        .onAppear { note = report?.adminNote ?? "" }
    }

    private func header(_ report: Report) -> some View {
        HStack(spacing: Theme.Spacing.sm) {
            AvatarView(photoID: report.personPhotoID, name: report.personName, size: 56)
            VStack(alignment: .leading, spacing: 3) {
                Text(report.personName).font(Theme.Font.title2)
                Text(report.personCity).font(Theme.Font.caption).foregroundStyle(Theme.Color.textSecondary)
                Text(report.source == .chat ? "Жалоба из чата" : "Жалоба на анкету")
                    .font(Theme.Font.caption2)
                    .foregroundStyle(Theme.Color.accentSoft)
            }
        }
    }

    private func detailsCard(_ report: Report) -> some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.xs) {
            Text(report.category).font(Theme.Font.captionBold).foregroundStyle(Theme.Color.accent)
            Text(report.details.isEmpty ? "Без подробностей" : report.details)
                .font(Theme.Font.body)
                .foregroundStyle(Theme.Color.textPrimary)
                .fixedSize(horizontal: false, vertical: true)
            Text(report.createdAt.formatted(date: .long, time: .shortened))
                .font(Theme.Font.caption2)
                .foregroundStyle(Theme.Color.textSecondary)
        }
        .cardStyle()
    }

    private func contextCard(_ report: Report) -> some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.xs) {
            Text("Переписка").font(Theme.Font.captionBold).foregroundStyle(Theme.Color.textSecondary)
            Text(report.context)
                .font(Theme.Font.caption)
                .foregroundStyle(Theme.Color.textPrimary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .cardStyle()
    }

    private func aiCard(_ report: Report) -> some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.sm) {
            HStack(spacing: Theme.Spacing.xs) {
                Image(systemName: "brain").foregroundStyle(Theme.Color.star)
                Text("Помощник").font(Theme.Font.bodyStrong)
                Spacer()
                Text(AdminSettings.aiToken.isEmpty ? "встроенный" : "нейросеть")
                    .font(Theme.Font.caption2)
                    .foregroundStyle(Theme.Color.textSecondary)
            }

            if isThinking {
                HStack(spacing: Theme.Spacing.xs) {
                    ProgressView().tint(Theme.Color.accent)
                    Text("Смотрю жалобу…").font(Theme.Font.caption).foregroundStyle(Theme.Color.textSecondary)
                }
            } else if let decision {
                VStack(alignment: .leading, spacing: 6) {
                    Text(decision.verdict.title)
                        .font(Theme.Font.captionBold)
                        .foregroundStyle(verdictColor(decision.verdict))
                    Text(decision.summary)
                        .font(Theme.Font.caption)
                        .foregroundStyle(Theme.Color.textPrimary)
                        .fixedSize(horizontal: false, vertical: true)
                    Text("Рекомендация: \(decision.recommendation)")
                        .font(Theme.Font.caption)
                        .foregroundStyle(Theme.Color.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                    if !decision.questions.isEmpty {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Что уточнить:").font(Theme.Font.caption2).foregroundStyle(Theme.Color.textSecondary)
                            ForEach(decision.questions, id: \.self) { question in
                                Text("• \(question)")
                                    .font(Theme.Font.caption2)
                                    .foregroundStyle(Theme.Color.textPrimary)
                            }
                        }
                    }
                }
            } else {
                Text("Нажмите — помощник прочитает жалобу, переписку и предложит, что делать.")
                    .font(Theme.Font.caption)
                    .foregroundStyle(Theme.Color.textSecondary)
            }

            if let aiError {
                Text(aiError).font(Theme.Font.caption2).foregroundStyle(Theme.Color.danger)
            }

            Button {
                Task { await askAI(report) }
            } label: {
                Label(decision == nil ? "Спросить помощника" : "Спросить ещё раз", systemImage: "sparkles")
            }
            .buttonStyle(SecondaryButtonStyle())
            .disabled(isThinking)
        }
        .cardStyle()
    }

    private func verdictColor(_ verdict: AIReportAdvisor.Verdict) -> Color {
        switch verdict {
        case .violation: return Theme.Color.danger
        case .unclear: return Theme.Color.warning
        case .noViolation: return Theme.Color.success
        }
    }

    private func decisionCard(_ report: Report) -> some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.sm) {
            Text("Решение").font(Theme.Font.captionBold).foregroundStyle(Theme.Color.textSecondary)
            HStack(spacing: Theme.Spacing.xs) {
                ForEach(Report.Status.allCases) { status in
                    Button {
                        LocalStore.shared.setReportStatus(status, id: report.id)
                        statusFlash = "Статус: \(status.title)"
                    } label: {
                        Text(status.title)
                            .font(Theme.Font.captionBold)
                            .foregroundStyle(report.status == status ? .white : Theme.Color.textSecondary)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 7)
                            .background(Capsule().fill(report.status == status ? Theme.Color.accent : Theme.Color.surfaceElevated))
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .cardStyle()
    }

    private func noteCard(_ report: Report) -> some View {
        VStack(alignment: .leading, spacing: Theme.Spacing.xs) {
            Text("Заметка для себя").font(Theme.Font.captionBold).foregroundStyle(Theme.Color.textSecondary)
            TextField("Что решил и почему", text: $note, axis: .vertical)
                .lineLimit(2...6)
                .focused($noteFocused)
                .font(Theme.Font.body)
                .padding(Theme.Spacing.sm)
                .background(RoundedRectangle(cornerRadius: Theme.Radius.md).fill(Theme.Color.surfaceElevated))
            Button("Сохранить заметку") {
                LocalStore.shared.setReportNote(note, id: report.id)
                statusFlash = "Заметка сохранена"
            }
            .buttonStyle(CompactPrimaryButtonStyle())
            .disabled(note == report.adminNote)
        }
        .cardStyle()
    }

    private func actionsCard(_ report: Report) -> some View {
        Button(role: .destructive) {
            LocalStore.shared.deleteReport(id: report.id)
            dismiss()
            onClose()
        } label: {
            Label("Удалить жалобу", systemImage: "trash")
        }
        .font(Theme.Font.body)
        .foregroundStyle(Theme.Color.danger)
        .cardStyle()
    }

    @MainActor
    private func askAI(_ report: Report) async {
        isThinking = true
        aiError = nil
        defer { isThinking = false }
        do {
            decision = try await AIReportAdvisor.shared.analyze(report)
        } catch {
            // Нейросеть недоступна — встроенный советник уже подставит разбор.
            decision = AIReportAdvisor.localAdvice(for: report)
            aiError = "Нейросеть недоступна (\(error.localizedDescription)). Показан встроенный разбор."
        }
    }
}

// MARK: - Настройка нейросети

struct AIAssistantSettingsView: View {
    @State private var provider = AdminSettings.aiProvider
    @State private var model = AdminSettings.aiModel
    @State private var token = AdminSettings.aiToken
    @State private var status: String?

    var body: some View {
        Form {
            Section {
                Picker("Провайдер", selection: $provider) {
                    Text("OpenAI").tag("openai")
                    Text("DeepSeek").tag("deepseek")
                }
                TextField("Модель", text: $model)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                SecureField("Ключ API", text: $token)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                Button("Проверить и сохранить") { Task { await check() } }
                    .disabled(token.isEmpty)
                if let status {
                    Text(status).font(Theme.Font.caption2).foregroundStyle(Theme.Color.textSecondary)
                }
            } header: {
                Text("Помощник по жалобам")
            } footer: {
                Text("Ключ хранится в Keychain владельца и никуда не отправляется, кроме API самого провайдера. Без ключа помощник работает на встроенных правилах: категория, описание и переписка — и готовый совет.")
                    .font(Theme.Font.caption2)
            }
        }
        .scrollContentBackground(.hidden)
        .background(Theme.Color.background.ignoresSafeArea())
        .dismissKeyboardOnTap()
        .navigationTitle("Нейросеть")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            provider = AdminSettings.aiProvider
            model = AdminSettings.aiModel
            token = AdminSettings.aiToken
        }
    }

    private func check() async {
        AdminSettings.aiProvider = provider
        AdminSettings.aiModel = model
        AdminSettings.aiToken = token
        status = "Проверяю…"
        do {
            let reply = try await AIReportAdvisor.shared.ping()
            status = reply.isEmpty ? "Ключ сохранён" : "Связь есть: \(reply.prefix(60))"
        } catch {
            status = "Ошибка: \(error.localizedDescription)"
        }
    }
}
