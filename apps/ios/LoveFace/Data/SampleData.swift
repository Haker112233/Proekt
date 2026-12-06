import Foundation

/// Анкеты для показа интерфейса в готовом приложении.
///
/// Это не «демо-режим»: каталог нужен, чтобы лента, лайки и переписка были
/// живыми до подключения сервера. Отключается в админ-панели
/// (Настройки → Админ-панель → «Демо-анкеты») — тогда лента работает только
/// с реальными людьми с backend.
enum SampleData {
    static let people: [Person] = [
        Person(id: "s1", displayName: "Анна", age: 27, gender: .female, city: "Москва",
               distanceKm: 2, bio: "Люблю выставки и кофе по утрам. Ищу человека, с которым можно молчать и не скучать.",
               job: "Дизайнер интерьеров", education: "РГХПУ им. Строганова", height: 170,
               goals: [.serious, .dating], interests: [.art, .cinema, .travel, .cooking],
               photoIDs: ["bundle:anna1", "bundle:anna2"], isVerified: true,
               lastActive: Date().addingTimeInterval(-120), wantsMatch: true,
               replyLines: ["Привет! Как проходит день?", "О, мне тоже так нравится 🙂", "А какие выставки любишь?", "Расскажи, где ты обычно бываешь по выходным?"]),
        Person(id: "s2", displayName: "Дмитрий", age: 30, gender: .male, city: "Москва",
               distanceKm: 4, bio: "Разработчик. Бегаю по утрам, готовлю пасту лучше, чем в ресторане.",
               job: "iOS-разработчик", education: "МФТИ", height: 182,
               goals: [.serious], interests: [.tech, .sport, .cooking, .music],
               photoIDs: ["bundle:dmitry1", "bundle:dmitry2"], isVerified: false,
               lastActive: Date().addingTimeInterval(-60), wantsMatch: true,
               replyLines: ["Привет! Видел твой профиль — классные фото.", "Что смотришь сейчас из сериалов?", "Давай как-нибудь выпьем кофе?", "Согласен на все сто 🙂"]),
        Person(id: "s3", displayName: "Мария", age: 25, gender: .female, city: "Санкт-Петербург",
               distanceKm: 8, bio: "Пишу код и стихи. Покажу свой любимый кинозал.",
               job: "Frontend-разработчик", education: "ИТМО", height: 165,
               goals: [.dating, .chat], interests: [.cinema, .books, .tech, .dating],
               photoIDs: ["bundle:maria1"], isVerified: true,
               lastActive: Date().addingTimeInterval(-900), wantsMatch: false,
               replyLines: ["Ого, привет!", "Какой у тебя любимый фильм?", "Ха, отличный вкус.", "Может, встретимся в центре?"]),
        Person(id: "s4", displayName: "Ольга", age: 29, gender: .female, city: "Москва",
               distanceKm: 3, bio: "Йога, горы, фотоплёнка. Верю в спокойные отношения без драмы.",
               job: "Фотограф", education: "Школа фотографии", height: 172,
               goals: [.serious, .friendship], interests: [.photo, .yoga, .nature, .travel],
               photoIDs: ["bundle:olga1", "bundle:olga2"], isVerified: true,
               lastActive: Date(), wantsMatch: true,
               replyLines: ["Привет! Люблю, когда пишут первыми.", "Горы — это моя слабость.", "А ты фотографируешь?", "Давай как-нибудь прогуляемся?"]),
        Person(id: "s5", displayName: "Максим", age: 33, gender: .male, city: "Екатеринбург",
               distanceKm: 12, bio: "Архитектор, велосипед, джаз. Ищу ту, с кем захочется строить дом.",
               job: "Архитектор", education: "УрФУ", height: 188,
               goals: [.serious], interests: [.art, .music, .sport, .travel],
               photoIDs: ["bundle:maxim1"], isVerified: false,
               lastActive: Date().addingTimeInterval(-3600), wantsMatch: true,
               replyLines: ["Привет! Красивый у тебя профиль.", "Джаз слушаешь?", "Давай выпьем кофе на неделе."]),
        Person(id: "s6", displayName: "Екатерина", age: 26, gender: .female, city: "Казань",
               distanceKm: 15, bio: "Врач, кошатница. Обожаю спонтанные поездки на выходные.",
               job: "Врач-терапевт", education: "КГМУ", height: 168,
               goals: [.dating, .friendship], interests: [.animals, .travel, .books, .music],
               photoIDs: ["bundle:ekaterina1"], isVerified: true,
               lastActive: Date().addingTimeInterval(-1800), wantsMatch: false,
               replyLines: ["Приветик! Как дела?", "Обожаю кошек, а у тебя есть питомец?", "Куда бы ты поехал на выходные?"]),
        Person(id: "s7", displayName: "Илья", age: 28, gender: .male, city: "Москва",
               distanceKm: 6, bio: "Играю в баскетбол, готовлю бургеры. Просто ищем хорошенькую компанию.",
               job: "Менеджер", education: "ВШЭ", height: 184,
               goals: [.friendship, .chat], interests: [.sport, .games, .cooking, .cars],
               photoIDs: ["bundle:ilya1"], isVerified: false,
               lastActive: Date().addingTimeInterval(-7200), wantsMatch: true,
               replyLines: ["Хэй! Как настроение?", "Баскетбол смотрела когда-нибудь?", "Давай сыграем в что-нибудь?"]),
        Person(id: "s8", displayName: "София", age: 24, gender: .female, city: "Новосибирск",
               distanceKm: 20, bio: "Учу языки, танцую сальсу. Жду того, кто умеет удивлять.",
               job: "Переводчик", education: "НГУ", height: 163,
               goals: [.dating, .chat], interests: [.languages, .dancing, .music, .travel],
               photoIDs: ["bundle:sofia1", "bundle:sofia2"], isVerified: true,
               lastActive: Date().addingTimeInterval(-4500), wantsMatch: true,
               replyLines: ["Привет! На каком языке говоришь?", "Сальса — это моя любовь.", "Обожаю знакомства, где всё искренне."])
    ]

    static let incomingLikes: [IncomingLike] = [
        IncomingLike(id: UUID().uuidString, person: people[2], createdAt: Date().addingTimeInterval(-600), isSuperLike: false),
        IncomingLike(id: UUID().uuidString, person: people[4], createdAt: Date().addingTimeInterval(-3600), isSuperLike: true),
        IncomingLike(id: UUID().uuidString, person: people[6], createdAt: Date().addingTimeInterval(-7200), isSuperLike: false)
    ]
}

extension Person {
    /// Для демо-анкет: отвечает ли взаимностью (нужно для показа мэтча).
    var wantsMatch: Bool {
        get { UserDefaults.standard.bool(forKey: "wantsMatch.\(id)") }
        set { UserDefaults.standard.set(newValue, forKey: "wantsMatch.\(id)") }
    }

    /// Заготовки ответов собеседника (заменятся сервером, когда он появится).
    var replyLines: [String] {
        get { UserDefaults.standard.stringArray(forKey: "replies.\(id)") ?? [] }
        set { UserDefaults.standard.set(newValue, forKey: "replies.\(id)") }
    }
}
