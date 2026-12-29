import fr from './fr.mjs';
import ja from './ja.mjs';
import ko from './ko.mjs';
import de from './de.mjs';
import es from './es.mjs';
import ru from './ru.mjs';
import vi from './vi.mjs';
import ptBR from './pt-BR.mjs';
import tr from './tr.mjs';
import th from './th.mjs';

export const LANGUAGE_LABELS = Object.freeze({
  "zh-CN": "简体中文",
  "zh-TW": "繁體中文",
  "en": "English",
  "fr": "Français",
  "ja": "日本語",
  "ko": "한국어",
  "de": "Deutsch",
  "es": "Español",
  "ru": "Русский",
  "vi": "Tiếng Việt",
  "pt-BR": "Português (Brasil)",
  "tr": "Türkçe",
  "th": "ไทย"
});
export const SUPPORTED_LANGUAGES = Object.freeze(Object.keys(LANGUAGE_LABELS));
const accountSwitchMessages = [
  'Account switch failed',
  'An account switch is in progress',
  'The desktop did not confirm the target account after restart. Saved credentials were kept. Check the current login and retry.',
  'The target account could not be confirmed in time. Check the current login and retry.',
  'The restart did not complete the account switch. Check the current login and retry.',
  'The target account will be checked after startup',
  'Account switch confirmed',
  'Last account switch did not take effect; current login does not match the target account',
  'System credential does not match active UI account; auto sync paused to protect local credentials',
  'Missing or mismatched system credential detected; auto sync paused to protect local credentials'
];
const accountSwitchTranslations = {
  fr: [
    'Échec du changement de compte', 'Changement de compte en cours',
    'Le compte cible n’a pas été confirmé après le redémarrage. Les identifiants ont été conservés. Vérifiez la session et réessayez.',
    'Le compte cible n’a pas été confirmé à temps. Vérifiez la session et réessayez.',
    'Le redémarrage n’a pas terminé le changement de compte. Vérifiez la session et réessayez.',
    'Le compte cible sera vérifié après le démarrage', 'Changement de compte confirmé',
    'Le dernier changement de compte n’a pas pris effet ; la session actuelle ne correspond pas au compte cible',
    'Les identifiants système ne correspondent pas au compte actif dans l’interface ; synchronisation automatique suspendue pour protéger les identifiants locaux',
    'Identifiants système manquants ou incohérents ; synchronisation automatique suspendue pour protéger les identifiants locaux'
  ],
  ja: [
    'アカウントを切り替えられませんでした', 'アカウントを切り替えています',
    '再起動後に切り替え先のアカウントを確認できませんでした。保存済みの認証情報は保持されています。現在のログインを確認して再試行してください。',
    '制限時間内に切り替え先のアカウントを確認できませんでした。現在のログインを確認して再試行してください。',
    '再起動でアカウントの切り替えが完了しませんでした。現在のログインを確認して再試行してください。',
    '起動後に切り替え先のアカウントを確認します', 'アカウントの切り替えを確認しました',
    '前回のアカウント切り替えが反映されませんでした。現在のログインと切り替え先が一致しません',
    'システムの認証情報が現在のUI上のアカウントと一致しないため、ローカル認証情報を保護するため自動同期を一時停止しました',
    'システムの認証情報が見つからないか現在のUIアカウントと一致しないため、ローカル認証情報を保護するため自動同期を一時停止しました'
  ],
  ko: [
    '계정 전환 실패', '계정 전환 진행 중',
    '다시 시작한 후 대상 계정을 확인하지 못했습니다. 저장된 자격 증명은 유지됩니다. 현재 로그인을 확인하고 다시 시도하세요.',
    '제한 시간 내에 대상 계정을 확인하지 못했습니다. 현재 로그인을 확인하고 다시 시도하세요.',
    '다시 시작했지만 계정 전환을 완료하지 못했습니다. 현재 로그인을 확인하고 다시 시도하세요.',
    '시작한 후 대상 계정을 확인합니다', '계정 전환 확인 완료',
    '마지막 계정 전환이 적용되지 않았습니다. 현재 로그인이 대상 계정과 일치하지 않습니다',
    '시스템 자격 증명이 현재 UI 계정과 일치하지 않아 로컬 자격 증명을 보호하기 위해 자동 동기화를 일시 중지했습니다',
    '시스템 자격 증명이 없거나 현재 UI 계정과 일치하지 않아 로컬 자격 증명을 보호하기 위해 자동 동기화를 일시 중지했습니다'
  ],
  de: [
    'Kontowechsel fehlgeschlagen', 'Kontowechsel läuft',
    'Das Zielkonto wurde nach dem Neustart nicht bestätigt. Gespeicherte Anmeldedaten blieben erhalten. Prüfe die aktuelle Anmeldung und versuche es erneut.',
    'Das Zielkonto wurde nicht rechtzeitig bestätigt. Prüfe die aktuelle Anmeldung und versuche es erneut.',
    'Der Neustart hat den Kontowechsel nicht abgeschlossen. Prüfe die aktuelle Anmeldung und versuche es erneut.',
    'Das Zielkonto wird nach dem Start geprüft', 'Kontowechsel bestätigt',
    'Der letzte Kontowechsel ist nicht wirksam geworden; die aktuelle Anmeldung stimmt nicht mit dem Zielkonto überein',
    'Die Systemanmeldedaten stimmen nicht mit dem aktiven UI-Konto überein; automatische Synchronisierung zum Schutz lokaler Anmeldedaten pausiert',
    'Fehlende oder abweichende Systemanmeldedaten erkannt; automatische Synchronisierung zum Schutz lokaler Anmeldedaten pausiert'
  ],
  es: [
    'No se pudo cambiar de cuenta', 'Cambio de cuenta en curso',
    'No se confirmó la cuenta de destino tras reiniciar. Se conservaron las credenciales guardadas. Comprueba la sesión actual e inténtalo de nuevo.',
    'No se confirmó la cuenta de destino a tiempo. Comprueba la sesión actual e inténtalo de nuevo.',
    'El reinicio no completó el cambio de cuenta. Comprueba la sesión actual e inténtalo de nuevo.',
    'La cuenta de destino se comprobará después del inicio', 'Cambio de cuenta confirmado',
    'El último cambio de cuenta no surtió efecto; la sesión actual no coincide con la cuenta de destino',
    'La credencial del sistema no coincide con la cuenta activa de la interfaz; se pausó la sincronización automática para proteger las credenciales locales',
    'Se detectó una credencial del sistema ausente o distinta a la cuenta de la interfaz; se pausó la sincronización automática para proteger las credenciales locales'
  ],
  ru: [
    'Не удалось сменить аккаунт', 'Выполняется смена аккаунта',
    'После перезапуска целевой аккаунт не подтверждён. Сохранённые данные для входа не удалены. Проверьте текущий аккаунт и повторите попытку.',
    'Не удалось вовремя подтвердить целевой аккаунт. Проверьте текущий аккаунт и повторите попытку.',
    'Смена аккаунта после перезапуска не завершилась. Проверьте текущий аккаунт и повторите попытку.',
    'Целевой аккаунт будет проверен после запуска', 'Смена аккаунта подтверждена',
    'Предыдущая смена аккаунта не сработала; текущий вход не совпадает с целевым аккаунтом',
    'Системные учётные данные не совпадают с активным аккаунтом в интерфейсе; автосинхронизация приостановлена для защиты локальных данных',
    'Системные учётные данные отсутствуют или не совпадают с аккаунтом в интерфейсе; автосинхронизация приостановлена для защиты локальных данных'
  ],
  vi: [
    'Không thể chuyển tài khoản', 'Đang chuyển tài khoản',
    'Không xác nhận được tài khoản đích sau khi khởi động lại. Thông tin đăng nhập đã lưu vẫn được giữ. Hãy kiểm tra phiên đăng nhập rồi thử lại.',
    'Không xác nhận được tài khoản đích trong thời hạn. Hãy kiểm tra phiên đăng nhập rồi thử lại.',
    'Khởi động lại chưa hoàn tất việc chuyển tài khoản. Hãy kiểm tra phiên đăng nhập rồi thử lại.',
    'Tài khoản đích sẽ được kiểm tra sau khi khởi động', 'Đã xác nhận chuyển tài khoản',
    'Lần chuyển tài khoản trước chưa có hiệu lực; phiên đăng nhập hiện tại không khớp với tài khoản đích',
    'Thông tin xác thực hệ thống không khớp với tài khoản đang hiển thị trên giao diện; đã tạm dừng tự động đồng bộ để bảo vệ thông tin xác thực cục bộ',
    'Không tìm thấy thông tin xác thực hệ thống hoặc không khớp với tài khoản đang hiển thị; đã tạm dừng tự động đồng bộ để bảo vệ thông tin xác thực cục bộ'
  ],
  'pt-BR': [
    'Falha ao trocar de conta', 'Troca de conta em andamento',
    'A conta de destino não foi confirmada após reiniciar. As credenciais salvas foram mantidas. Confira a sessão atual e tente novamente.',
    'A conta de destino não foi confirmada a tempo. Confira a sessão atual e tente novamente.',
    'A reinicialização não concluiu a troca de conta. Confira a sessão atual e tente novamente.',
    'A conta de destino será verificada após a inicialização', 'Troca de conta confirmada',
    'A última troca de conta não entrou em vigor; o login atual não corresponde à conta de destino',
    'A credencial do sistema não corresponde à conta ativa na interface; sincronização automática pausada para proteger as credenciais locais',
    'Credencial do sistema ausente ou divergente detectada; sincronização automática pausada para proteger as credenciais locais'
  ],
  tr: [
    'Hesap değiştirilemedi', 'Hesap değiştiriliyor',
    'Yeniden başlatmadan sonra hedef hesap doğrulanamadı. Kayıtlı kimlik bilgileri korundu. Mevcut oturumu kontrol edip tekrar deneyin.',
    'Hedef hesap zamanında doğrulanamadı. Mevcut oturumu kontrol edip tekrar deneyin.',
    'Yeniden başlatma hesap değişikliğini tamamlamadı. Mevcut oturumu kontrol edip tekrar deneyin.',
    'Hedef hesap başlangıçtan sonra kontrol edilecek', 'Hesap değişikliği doğrulandı',
    'Son hesap değişikliği uygulanmadı; mevcut oturum hedef hesapla eşleşmiyor',
    'Sistem kimlik bilgisi etkin arayüz hesabıyla eşleşmiyor; yerel kimlik bilgilerini korumak için otomatik eşitleme duraklatıldı',
    'Eksik veya uyuşmayan sistem kimlik bilgisi algılandı; yerel kimlik bilgilerini korumak için otomatik eşitleme duraklatıldı'
  ],
  th: [
    'สลับบัญชีไม่สำเร็จ', 'กำลังสลับบัญชี',
    'ไม่สามารถยืนยันบัญชีปลายทางหลังรีสตาร์ท ข้อมูลรับรองที่บันทึกไว้ยังคงอยู่ กรุณาตรวจสอบการเข้าสู่ระบบปัจจุบันแล้วลองใหม่',
    'ไม่สามารถยืนยันบัญชีปลายทางได้ทันเวลา กรุณาตรวจสอบการเข้าสู่ระบบปัจจุบันแล้วลองใหม่',
    'การรีสตาร์ทไม่ได้ทำการสลับบัญชีให้เสร็จสมบูรณ์ กรุณาตรวจสอบการเข้าสู่ระบบปัจจุบันแล้วลองใหม่',
    'จะตรวจสอบบัญชีปลายทางหลังเปิดแอป', 'ยืนยันการสลับบัญชีแล้ว',
    'การสลับบัญชีครั้งล่าสุดยังไม่มีผล การเข้าสู่ระบบปัจจุบันไม่ตรงกับบัญชีปลายทาง',
    'ข้อมูลรับรองระบบไม่ตรงกับบัญชีที่แสดงบนหน้าจอ จึงหยุดการซิงค์อัตโนมัติชั่วคราวเพื่อปกป้องข้อมูลรับรองในเครื่อง',
    'ไม่พบข้อมูลรับรองระบบหรือไม่ตรงกับบัญชีที่แสดงบนหน้าจอ จึงหยุดการซิงค์อัตโนมัติชั่วคราวเพื่อปกป้องข้อมูลรับรองในเครื่อง'
  ]
};
const streamStallMessages = [
  'Stream stall timeout (EOF/Idle)',
  'Possible stream stall',
  'Possible stall',
  'Stream stall',
  'Stream stall events',
  'No new output or step progress detected for over 90s; may be long thinking or an upstream stream drop. Agy Kit never auto-cancels native requests; stop and retry manually if needed.',
  'Upstream stream connection dropped or hit the 10m idle timeout'
];
const streamStallTranslations = {
  fr: [
    'Expiration du flux (EOF/Idle)',
    'Interruption possible du flux',
    'Blocage possible',
    'Flux interrompu',
    'Interruptions de flux',
    'Aucune nouvelle sortie ni etape detectee depuis plus de 90 s ; reflexion longue ou coupure du flux amont. Agy Kit n interrompt jamais les requetes natives ; arretez et reessayez manuellement si besoin.',
    'La connexion de flux amont a ete coupee ou a atteint le delai d inactivite de 10 min'
  ],
  ja: [
    'ストリーム中断タイムアウト (EOF/Idle)',
    'ストリーム中断の可能性',
    '中断の可能性',
    'ストリーム中断',
    'ストリーム中断回数',
    '90 秒以上新しい出力やステップの進行が検出されていません。長い思考中または上流ストリーム切断の可能性があります。Agy Kit はネイティブ処理を自動中断しないため、必要に応じて手動で停止して再試行してください。',
    '上流ストリーム接続が予期せず切断されたか、10 分のアイドルタイムアウトに達しました'
  ],
  ko: [
    '스트림 중단 시간 초과 (EOF/Idle)',
    '스트림 중단 의심',
    '중단 의심',
    '스트림 중단',
    '스트림 중단 횟수',
    '90초 이상 새 출력이나 단계 진행이 감지되지 않았습니다. 긴 추론 중이거나 상위 스트림 끊김일 수 있습니다. Agy Kit는 네이티브 요청을 자동 취소하지 않으므로 필요 시 수동으로 중지 후 다시 시도하세요.',
    '상위 스트림 연결이 예기치 않게 끊겼거나 10분 유휴 시간 초과에 도달했습니다'
  ],
  de: [
    'Stream-Abbruch-Zeitueberschreitung (EOF/Idle)',
    'Moeglicher Stream-Abbruch',
    'Moeglicher Abbruch',
    'Stream-Abbruch',
    'Stream-Abbrueche',
    'Seit ueber 90 s keine neue Ausgabe oder Schrittfolge erkannt; moeglicherweise langes Denken oder ein abgebrochener Upstream-Stream. Agy Kit bricht native Anfragen nie automatisch ab; bei Bedarf manuell stoppen und erneut senden.',
    'Upstream-Stream-Verbindung unterbrochen oder 10-Minuten-Leerlauflimit erreicht'
  ],
  es: [
    'Tiempo agotado por corte de flujo (EOF/Idle)',
    'Posible corte de flujo',
    'Posible corte',
    'Corte de flujo',
    'Cortes de flujo',
    'No se detecta nueva salida ni avance de pasos desde hace mas de 90 s; puede ser pensamiento largo o un corte del flujo superior. Agy Kit nunca cancela solicitudes nativas automaticamente; detenga y reintente manualmente si lo necesita.',
    'La conexion de flujo superior se corto inesperadamente o alcanzo el limite de inactividad de 10 min'
  ],
  ru: [
    'Таймаут обрыва потока (EOF/Idle)',
    'Возможный обрыв потока',
    'Возможный обрыв',
    'Обрыв потока',
    'Обрывы потока',
    'Более 90 с нет нового вывода или шагов; возможно долгое размышление или обрыв внешнего потока. Agy Kit никогда не отменяет нативные запросы автоматически; при необходимости остановите и повторите вручную.',
    'Внешнее потоковое соединение прервалось или достигло 10-минутного таймаута простоя'
  ],
  vi: [
    'Het thoi gian do dut luong (EOF/Idle)',
    'Nghi ngo dut luong im lang',
    'Nghi dut luong',
    'Dut luong',
    'So lan dut luong',
    'Hon 90 giay khong co dau ra hoac buoc moi; co the dang suy luan lau hoac dut luong proxy. Agy Kit khong tu dong huy yeu cau goc; hay dung va thu lai thu cong neu can.',
    'Ket noi luong nguon bi ngat dot ngot hoac cham gioi han cho 10 phut'
  ],
  'pt-BR': [
    'Tempo limite por queda de fluxo (EOF/Idle)',
    'Possivel queda de fluxo',
    'Possivel queda',
    'Queda de fluxo',
    'Quedas de fluxo',
    'Nenhuma nova saida ou etapa detectada ha mais de 90 s; pode ser raciocinio longo ou queda do fluxo. O Agy Kit nunca cancela requisicoes nativas automaticamente; pare e tente novamente manualmente se precisar.',
    'Conexao de fluxo interrompida inesperadamente ou atingiu o limite ocioso de 10 min'
  ],
  tr: [
    'Akis kesintisi zaman asimi (EOF/Idle)',
    'Olasi akis kesintisi',
    'Olasi kesinti',
    'Akis kesintisi',
    'Akis kesintileri',
    '90 saniyeden uzun suredir yeni cikti veya adim algilanmadi; uzun dusunme veya ust akis kopmasi olabilir. Agy Kit yerel istekleri asla otomatik iptal etmez; gerekirse elle durdurup yeniden deneyin.',
    'Ust akis baglantisi beklenmedik sekilde koptu veya 10 dakikalik bos kalma suresine ulasti'
  ],
  th: [
    'หมดเวลาเนื่องจากสตรีมขาดช่วง (EOF/Idle)',
    'อาจเกิดสตรีมค้างเงียบ',
    'อาจสตรีมค้าง',
    'สตรีมขาดช่วง',
    'จำนวนครั้งที่สตรีมขาดช่วง',
    'ไม่พบข้อความหรือขั้นตอนใหม่เกิน 90 วินาที อาจกำลังคิดนานหรือสตรีมต้นทางหลุด Agy Kit จะไม่ยกเลิกคำขอเดิมโดยอัตโนมัติ หากจำเป็นให้หยุดและลองใหม่ด้วยตนเอง',
    'การเชื่อมต่อสตรีมต้นทางหลุดกะทันหันหรือครบเวลาว่าง 10 นาที'
  ]
};
const convContextMenuMessages = [
  'Rename conversation',
  'Delete conversation',
  'Delete this conversation permanently? This action cannot be undone.',
  'Copy conversation name',
  'Copy conversation ID',
  'Failed to update unread status'
];
const convContextMenuTranslations = {
  fr: [
    'Renommer la conversation',
    'Supprimer la conversation',
    'Supprimer definitivement cette conversation ? Cette action est irreversible.',
    'Copier le nom de la conversation',
    'Copier l ID de la conversation',
    'Echec de la mise a jour du statut non lu'
  ],
  ja: [
    '会話の名前を変更',
    '会話を削除',
    'この会話を完全に削除しますか？この操作は取り消せません。',
    '会話名をコピー',
    '会話 ID をコピー',
    '未読状態の更新に失敗しました'
  ],
  ko: [
    '대화 이름 변경',
    '대화 삭제',
    '이 대화를 영구적으로 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.',
    '대화 이름 복사',
    '대화 ID 복사',
    '읽지 않음 상태를 업데이트하지 못했습니다'
  ],
  de: [
    'Unterhaltung umbenennen',
    'Unterhaltung loeschen',
    'Diese Unterhaltung dauerhaft loeschen? Diese Aktion kann nicht rueckgaengig gemacht werden.',
    'Unterhaltungsnamen kopieren',
    'Unterhaltungs-ID kopieren',
    'Ungelesen-Status konnte nicht aktualisiert werden'
  ],
  es: [
    'Renombrar conversacion',
    'Eliminar conversacion',
    'Eliminar esta conversacion permanentemente? Esta accion no se puede deshacer.',
    'Copiar nombre de la conversacion',
    'Copiar ID de la conversacion',
    'No se pudo actualizar el estado de no leido'
  ],
  ru: [
    'Переименовать диалог',
    'Удалить диалог',
    'Удалить этот диалог навсегда? Это действие нельзя отменить.',
    'Копировать название диалога',
    'Копировать ID диалога',
    'Не удалось обновить статус непрочитанного'
  ],
  vi: [
    'Doi ten cuoc tro chuyen',
    'Xoa cuoc tro chuyen',
    'Xoa vinh vien cuoc tro chuyen nay? Hanh dong nay khong the hoan tac.',
    'Sao chep ten cuoc tro chuyen',
    'Sao chep ID cuoc tro chuyen',
    'Khong the cap nhat trang thai chua doc'
  ],
  'pt-BR': [
    'Renomear conversa',
    'Excluir conversa',
    'Excluir esta conversa permanentemente? Esta acao nao pode ser desfeita.',
    'Copiar nome da conversa',
    'Copiar ID da conversa',
    'Falha ao atualizar o status de nao lida'
  ],
  tr: [
    'Sohbeti yeniden adlandir',
    'Sohbeti sil',
    'Bu sohbet kalici olarak silinsin mi? Bu islem geri alinamaz.',
    'Sohbet adini kopyala',
    'Sohbet kimligini kopyala',
    'Okunmadi durumu guncellenemedi'
  ],
  th: [
    'เปลี่ยนชื่อการสนทนา',
    'ลบการสนทนา',
    'ลบการสนทนานี้อย่างถาวรหรือไม่ การดำเนินการนี้ไม่สามารถย้อนกลับได้',
    'คัดลอกชื่อการสนทนา',
    'คัดลอกรหัสการสนทนา',
    'อัปเดตสถานะยังไม่ได้อ่านไม่สำเร็จ'
  ]
};
const accountVerifyMessages = [
  'Window account',
  'Reapply',
  'Reapply saved credentials',
  'The window account could not be verified. Live quota is paused.'
];
const accountVerifyTranslations = {
  fr: [
    'Compte de cette fenêtre',
    'Réappliquer',
    'Réappliquer les identifiants enregistrés',
    'Le compte de cette fenêtre n’a pas pu être vérifié. Le suivi du quota en temps réel est suspendu.'
  ],
  ja: [
    'このウィンドウのアカウント',
    '再適用',
    '保存済みの認証情報を再適用',
    'このウィンドウのアカウントを確認できませんでした。リアルタイムの利用枠更新を一時停止しています。'
  ],
  ko: [
    '이 창의 계정',
    '다시 적용',
    '저장된 자격 증명 다시 적용',
    '이 창의 계정을 확인할 수 없습니다. 실시간 할당량 업데이트를 일시 중지했습니다.'
  ],
  de: [
    'Konto dieses Fensters',
    'Erneut anwenden',
    'Gespeicherte Anmeldedaten erneut anwenden',
    'Das Konto dieses Fensters konnte nicht bestätigt werden. Die Live-Aktualisierung des Kontingents ist pausiert.'
  ],
  es: [
    'Cuenta de esta ventana',
    'Volver a aplicar',
    'Volver a aplicar las credenciales guardadas',
    'No se pudo verificar la cuenta de esta ventana. Se ha pausado la actualización de la cuota en tiempo real.'
  ],
  ru: [
    'Аккаунт этого окна',
    'Применить снова',
    'Снова применить сохранённые учётные данные',
    'Не удалось подтвердить аккаунт этого окна. Обновление квоты в реальном времени приостановлено.'
  ],
  vi: [
    'Tài khoản của cửa sổ này',
    'Áp dụng lại',
    'Áp dụng lại thông tin đăng nhập đã lưu',
    'Không thể xác minh tài khoản của cửa sổ này. Đã tạm dừng cập nhật hạn mức theo thời gian thực.'
  ],
  'pt-BR': [
    'Conta desta janela',
    'Reaplicar',
    'Reaplicar as credenciais salvas',
    'Não foi possível verificar a conta desta janela. A atualização da cota em tempo real está pausada.'
  ],
  tr: [
    'Bu pencerenin hesabı',
    'Yeniden uygula',
    'Kayıtlı kimlik bilgilerini yeniden uygula',
    'Bu pencerenin hesabı doğrulanamadı. Gerçek zamanlı kota güncellemeleri duraklatıldı.'
  ],
  th: [
    'บัญชีของหน้าต่างนี้',
    'ใช้อีกครั้ง',
    'ใช้ข้อมูลรับรองที่บันทึกไว้อีกครั้ง',
    'ยืนยันบัญชีของหน้าต่างนี้ไม่ได้ จึงหยุดอัปเดตโควตาแบบเรียลไทม์ชั่วคราว'
  ]
};
const accountVerifyPatterns = {
  fr: [
    ['^System credentials belong to (.+)\\. The window account could not be verified\\. Live quota is paused\\.$', 'Les identifiants système appartiennent à $1. Le compte de cette fenêtre n’a pas pu être vérifié. Le suivi du quota en temps réel est suspendu.', ''],
    ['^Reapply the saved credentials for (.+)\\.$', 'Réappliquer les identifiants enregistrés pour $1.', '']
  ],
  ja: [
    ['^System credentials belong to (.+)\\. The window account could not be verified\\. Live quota is paused\\.$', 'システムの認証情報は $1 のものです。このウィンドウのアカウントを確認できませんでした。リアルタイムの利用枠更新を一時停止しています。', ''],
    ['^Reapply the saved credentials for (.+)\\.$', '$1 の保存済みの認証情報を再適用します。', '']
  ],
  ko: [
    ['^System credentials belong to (.+)\\. The window account could not be verified\\. Live quota is paused\\.$', '시스템 자격 증명은 $1 계정의 것입니다. 이 창의 계정을 확인할 수 없습니다. 실시간 할당량 업데이트를 일시 중지했습니다.', ''],
    ['^Reapply the saved credentials for (.+)\\.$', '$1 계정에 저장된 자격 증명을 다시 적용합니다.', '']
  ],
  de: [
    ['^System credentials belong to (.+)\\. The window account could not be verified\\. Live quota is paused\\.$', 'Die Systemanmeldedaten gehören zu $1. Das Konto dieses Fensters konnte nicht bestätigt werden. Die Live-Aktualisierung des Kontingents ist pausiert.', ''],
    ['^Reapply the saved credentials for (.+)\\.$', 'Gespeicherte Anmeldedaten für $1 erneut anwenden.', '']
  ],
  es: [
    ['^System credentials belong to (.+)\\. The window account could not be verified\\. Live quota is paused\\.$', 'Las credenciales del sistema pertenecen a $1. No se pudo verificar la cuenta de esta ventana. Se ha pausado la actualización de la cuota en tiempo real.', ''],
    ['^Reapply the saved credentials for (.+)\\.$', 'Volver a aplicar las credenciales guardadas de $1.', '']
  ],
  ru: [
    ['^System credentials belong to (.+)\\. The window account could not be verified\\. Live quota is paused\\.$', 'Системные учётные данные принадлежат аккаунту $1. Не удалось подтвердить аккаунт этого окна. Обновление квоты в реальном времени приостановлено.', ''],
    ['^Reapply the saved credentials for (.+)\\.$', 'Снова применить сохранённые учётные данные аккаунта $1.', '']
  ],
  vi: [
    ['^System credentials belong to (.+)\\. The window account could not be verified\\. Live quota is paused\\.$', 'Thông tin đăng nhập của hệ thống thuộc về $1. Không thể xác minh tài khoản của cửa sổ này. Đã tạm dừng cập nhật hạn mức theo thời gian thực.', ''],
    ['^Reapply the saved credentials for (.+)\\.$', 'Áp dụng lại thông tin đăng nhập đã lưu cho $1.', '']
  ],
  'pt-BR': [
    ['^System credentials belong to (.+)\\. The window account could not be verified\\. Live quota is paused\\.$', 'As credenciais do sistema pertencem a $1. Não foi possível verificar a conta desta janela. A atualização da cota em tempo real está pausada.', ''],
    ['^Reapply the saved credentials for (.+)\\.$', 'Reaplicar as credenciais salvas de $1.', '']
  ],
  tr: [
    ['^System credentials belong to (.+)\\. The window account could not be verified\\. Live quota is paused\\.$', 'Sistem kimlik bilgileri $1 hesabına ait. Bu pencerenin hesabı doğrulanamadı. Gerçek zamanlı kota güncellemeleri duraklatıldı.', ''],
    ['^Reapply the saved credentials for (.+)\\.$', '$1 hesabının kayıtlı kimlik bilgilerini yeniden uygula.', '']
  ],
  th: [
    ['^System credentials belong to (.+)\\. The window account could not be verified\\. Live quota is paused\\.$', 'ข้อมูลรับรองของระบบเป็นของ $1 ยืนยันบัญชีของหน้าต่างนี้ไม่ได้ จึงหยุดอัปเดตโควตาแบบเรียลไทม์ชั่วคราว', ''],
    ['^Reapply the saved credentials for (.+)\\.$', 'ใช้ข้อมูลรับรองที่บันทึกไว้ของ $1 อีกครั้ง', '']
  ]
};
const bundledRulesTranslations = {
  fr: ['Règles de conversation intégrées', 'Gérez les règles intégrées de Agy Kit. Redémarrez Antigravity et ouvrez une nouvelle conversation pour appliquer les modifications.'],
  ja: ['組み込みの会話ルール', 'Agy Kit の組み込みルールを切り替えます。変更を適用するには Antigravity を再起動し、新しい会話を開いてください。'],
  ko: ['기본 제공 대화 규칙', 'Agy Kit에서 기본 제공하는 규칙을 켜거나 끕니다. 변경 사항을 적용하려면 Antigravity를 다시 시작하고 새 대화를 여세요.'],
  de: ['Integrierte Gesprächsregeln', 'Steuere die integrierten Regeln von Agy Kit. Starte Antigravity neu und öffne ein neues Gespräch, um Änderungen anzuwenden.'],
  es: ['Reglas de conversación incluidas', 'Controla las reglas incluidas en Agy Kit. Reinicia Antigravity y abre una conversación nueva para aplicar los cambios.'],
  ru: ['Встроенные правила бесед', 'Управляйте встроенными правилами Agy Kit. Чтобы применить изменения, перезапустите Antigravity и откройте новую беседу.'],
  vi: ['Quy tắc hội thoại tích hợp', 'Bật hoặc tắt các quy tắc tích hợp của Agy Kit. Khởi động lại Antigravity và mở cuộc trò chuyện mới để áp dụng thay đổi.'],
  'pt-BR': ['Regras de conversa integradas', 'Ative ou desative as regras integradas do Agy Kit. Reinicie o Antigravity e abra uma nova conversa para aplicar as alterações.'],
  tr: ['Yerleşik sohbet kuralları', 'Agy Kit ile gelen kuralları açın veya kapatın. Değişiklikleri uygulamak için Antigravity’yi yeniden başlatın ve yeni bir sohbet açın.'],
  th: ['กฎการสนทนาในตัว', 'เปิดหรือปิดกฎในตัวของ Agy Kit เริ่ม Antigravity ใหม่และเปิดการสนทนาใหม่เพื่อใช้การเปลี่ยนแปลง']
};

const externalWorkerMessages = [
  'Full access',
  'An explicit request can let local Codex run without a sandbox, access host files and the network, and execute host commands.',
  'Unattributed'
];
const externalWorkerTranslations = {
  fr: ['Accès complet', 'Une demande explicite permet à Codex en local de fonctionner sans bac à sable, d’accéder aux fichiers de l’hôte et au réseau et d’exécuter des commandes sur l’hôte.', 'Sans attribution'],
  ja: ['フルアクセス', '明示的に要求すると、ローカルの Codex はサンドボックスなしで動作し、ホストのファイルやネットワークへのアクセスとホスト上でのコマンド実行が可能になります。', '会話未割り当て'],
  ko: ['전체 액세스', '명시적으로 요청하면 로컬 Codex가 샌드박스 없이 실행되어 호스트 파일과 네트워크에 액세스하고 호스트에서 명령을 실행할 수 있습니다.', '미할당'],
  de: ['Vollzugriff', 'Auf ausdrückliche Anfrage kann der lokale Codex ohne Sandbox laufen, auf Dateien des Hosts und das Netzwerk zugreifen und Befehle auf dem Host ausführen.', 'Nicht zugeordnet'],
  es: ['Acceso completo', 'Una solicitud explícita permite que Codex local se ejecute sin aislamiento, acceda a los archivos del equipo y a la red, y ejecute comandos en el equipo.', 'Sin atribuir'],
  ru: ['Полный доступ', 'При явном запросе локальный Codex может работать без песочницы, получать доступ к файлам хоста и сети, а также выполнять команды на хосте.', 'Без привязки'],
  vi: ['Toàn quyền truy cập', 'Khi có yêu cầu rõ ràng, Codex cục bộ có thể chạy ngoài môi trường cách ly, truy cập tệp trên máy và mạng, đồng thời thực thi lệnh trên máy.', 'Chưa gán'],
  'pt-BR': ['Acesso total', 'Uma solicitação explícita permite que o Codex local rode sem isolamento, acesse os arquivos da máquina e a rede e execute comandos na máquina.', 'Sem atribuição'],
  tr: ['Tam erişim', 'Açık bir istek, yerel Codex’in korumalı alan olmadan çalışmasına, ana makinenin dosyalarına ve ağa erişmesine ve ana makinede komut çalıştırmasına izin verir.', 'Atanmamış'],
  th: ['เข้าถึงทั้งหมด', 'เมื่อมีคำขออย่างชัดเจน Codex ในเครื่องสามารถทำงานโดยไม่มีแซนด์บ็อกซ์ เข้าถึงไฟล์ในเครื่องและเครือข่าย และเรียกใช้คำสั่งบนเครื่องได้', 'ไม่ได้ระบุที่มา']
};

const codexQuotaTranslations = {
  fr: ['Afficher le quota Codex local', 'Afficher dans l’aperçu le quota restant sur 5 heures et sur une semaine pour Codex en local.'],
  ja: ['ローカルの Codex 使用枠を表示', 'ローカルの Codex の 5 時間枠と週間枠の残量を概要に表示します。'],
  ko: ['로컬 Codex 할당량 표시', '개요에 로컬 Codex의 5시간 및 주간 잔여 할당량을 표시합니다.'],
  de: ['Lokales Codex-Kontingent anzeigen', 'Zeigt in der Übersicht das verbleibende 5-Stunden- und Wochenkontingent für lokales Codex an.'],
  es: ['Mostrar la cuota de Codex local', 'Muestra en el resumen la cuota restante de 5 horas y semanal de Codex local.'],
  ru: ['Показывать квоту локального Codex', 'Показывает в обзоре остаток квоты локального Codex за 5 часов и за неделю.'],
  vi: ['Hiện hạn mức Codex cục bộ', 'Hiện hạn mức 5 giờ và hạn mức tuần còn lại của Codex cục bộ trong phần tổng quan.'],
  'pt-BR': ['Mostrar a cota local do Codex', 'Mostra na visão geral as cotas restantes de 5 horas e da semana para o Codex local.'],
  tr: ['Yerel Codex kotasını göster', 'Genel görünümde yerel Codex’in kalan 5 saatlik ve haftalık kotasını gösterir.'],
  th: ['แสดงโควตา Codex ในเครื่อง', 'แสดงโควตารอบ 5 ชั่วโมงและรายสัปดาห์ที่เหลือของ Codex ในเครื่องในหน้าภาพรวม']
};

const linkMenuMessages = [
  "Open In",
  "Built-in Browser (Default)",
  "External Browser (Default)",
  "Side Panel",
  "Side Panel (Default)",
  "New Tab (Default)",
  "Link Settings"
];

const linkMenuTranslations = {
  "fr": [
    "Ouvrir dans",
    "Navigateur intégré (par défaut)",
    "Navigateur externe (par défaut)",
    "Panneau latéral",
    "Panneau latéral (par défaut)",
    "Nouvel onglet (par défaut)",
    "Paramètres des liens"
  ],
  "ja": [
    "開く場所",
    "内蔵ブラウザ（既定）",
    "外部ブラウザ（既定）",
    "サイドパネル",
    "サイドパネル（既定）",
    "新しいタブ（既定）",
    "リンク設定"
  ],
  "ko": [
    "열기 위치",
    "내장 브라우저(기본값)",
    "외부 브라우저(기본값)",
    "사이드 패널",
    "사이드 패널(기본값)",
    "새 탭(기본값)",
    "링크 설정"
  ],
  "de": [
    "Öffnen in",
    "Integrierter Browser (Standard)",
    "Externer Browser (Standard)",
    "Seitenleiste",
    "Seitenleiste (Standard)",
    "Neuer Tab (Standard)",
    "Link-Einstellungen"
  ],
  "es": [
    "Abrir en",
    "Navegador integrado (predeterminado)",
    "Navegador externo (predeterminado)",
    "Panel lateral",
    "Panel lateral (predeterminado)",
    "Nueva pestaña (predeterminada)",
    "Configuración de enlaces"
  ],
  "ru": [
    "Открыть в",
    "Встроенный браузер (по умолчанию)",
    "Внешний браузер (по умолчанию)",
    "Боковая панель",
    "Боковая панель (по умолчанию)",
    "Новая вкладка (по умолчанию)",
    "Настройки ссылок"
  ],
  "vi": [
    "Mở bằng",
    "Trình duyệt tích hợp (mặc định)",
    "Trình duyệt ngoài (mặc định)",
    "Bảng bên",
    "Bảng bên (mặc định)",
    "Thẻ mới (mặc định)",
    "Cài đặt liên kết"
  ],
  "pt-BR": [
    "Abrir em",
    "Navegador integrado (padrão)",
    "Navegador externo (padrão)",
    "Painel lateral",
    "Painel lateral (padrão)",
    "Nova guia (padrão)",
    "Configurações de links"
  ],
  "tr": [
    "Şurada aç",
    "Yerleşik Tarayıcı (Varsayılan)",
    "Harici Tarayıcı (Varsayılan)",
    "Yan panel",
    "Yan panel (Varsayılan)",
    "Yeni sekme (Varsayılan)",
    "Bağlantı ayarları"
  ],
  "th": [
    "เปิดใน",
    "เบราว์เซอร์ในตัว (ค่าเริ่มต้น)",
    "เบราว์เซอร์ภายนอก (ค่าเริ่มต้น)",
    "แผงด้านข้าง",
    "แผงด้านข้าง (ค่าเริ่มต้น)",
    "แท็บใหม่ (ค่าเริ่มต้น)",
    "การตั้งค่าลิงก์"
  ]
};

const monitorMessages = [
  "Keep read chats in top group",
  "Keep viewed chats in the monitor group until you dismiss them or clear all read chats.",
  "Clear read",
  "Dismiss read chat",
  "Read"
];

const monitorTranslations = {
  "fr": [
    "Conserver les discussions lues dans le groupe supérieur",
    "Les discussions consultées restent dans le groupe de suivi jusqu’à leur retrait individuel ou collectif.",
    "Effacer les discussions lues",
    "Retirer la discussion lue",
    "Lu"
  ],
  "ja": [
    "既読の会話を上部グループに残す",
    "閲覧済みの会話は、個別に削除するか既読を一括で消去するまで監視グループに残ります。",
    "既読を消去",
    "既読の会話を取り除く",
    "既読"
  ],
  "ko": [
    "읽은 대화를 상단 그룹에 유지",
    "확인한 대화는 개별적으로 숨기거나 읽은 대화를 모두 지울 때까지 모니터링 그룹에 남습니다.",
    "읽은 대화 지우기",
    "읽은 대화 숨기기",
    "읽음"
  ],
  "de": [
    "Gelesene Chats in der oberen Gruppe behalten",
    "Geöffnete Chats bleiben in der Monitorgruppe, bis du sie einzeln entfernst oder alle gelesenen Chats ausblendest.",
    "Gelesene ausblenden",
    "Gelesenen Chat ausblenden",
    "Gelesen"
  ],
  "es": [
    "Conservar chats leídos en el grupo superior",
    "Los chats vistos permanecen en el grupo de seguimiento hasta que los quites uno a uno o borres todos los leídos.",
    "Quitar leídos",
    "Quitar chat leído",
    "Leído"
  ],
  "ru": [
    "Оставлять прочитанные чаты в верхней группе",
    "Просмотренные чаты остаются в группе мониторинга, пока вы не уберёте их по одному или все сразу.",
    "Убрать прочитанные",
    "Убрать прочитанный чат",
    "Прочитано"
  ],
  "vi": [
    "Giữ cuộc trò chuyện đã đọc trong nhóm trên cùng",
    "Các cuộc trò chuyện đã xem vẫn nằm trong nhóm theo dõi cho đến khi bạn bỏ từng mục hoặc dọn tất cả mục đã đọc.",
    "Dọn mục đã đọc",
    "Bỏ cuộc trò chuyện đã đọc",
    "Đã đọc"
  ],
  "pt-BR": [
    "Manter conversas lidas no grupo superior",
    "As conversas visualizadas ficam no grupo de monitoramento até serem removidas individualmente ou todas de uma vez.",
    "Limpar lidas",
    "Remover conversa lida",
    "Lida"
  ],
  "tr": [
    "Okunan sohbetleri üst grupta tut",
    "Görüntülenen sohbetler, tek tek kaldırılana veya tüm okunanlar temizlenene kadar izleme grubunda kalır.",
    "Okunanları temizle",
    "Okunan sohbeti kaldır",
    "Okundu"
  ],
  "th": [
    "เก็บแชทที่อ่านแล้วในกลุ่มด้านบน",
    "แชทที่ดูแล้วจะอยู่ในกลุ่มติดตามจนกว่าจะนำออกทีละรายการหรือล้างรายการที่อ่านแล้วทั้งหมด",
    "ล้างรายการที่อ่านแล้ว",
    "นำแชทที่อ่านแล้วออก",
    "อ่านแล้ว"
  ]
};

const messageEditMessages = [
  'Wait for the current turn to finish before editing this message.',
  'This message cannot be edited right now.',
  'Could not revert to this message. Your edit was kept.',
  'Could not send the edited message. Your edit was kept.'
];
const messageEditTranslations = {
  fr: ['Attendez la fin du tour en cours avant de modifier ce message.', 'Ce message ne peut pas être modifié pour le moment.', 'Impossible de revenir à ce message. Votre modification a été conservée.', 'Impossible d’envoyer le message modifié. Votre modification a été conservée.'],
  ja: ['現在のターンが終わってから、このメッセージを編集してください。', '現在、このメッセージは編集できません。', 'このメッセージまで戻せませんでした。編集内容は保持されています。', '編集したメッセージを送信できませんでした。編集内容は保持されています。'],
  ko: ['현재 턴이 끝난 후 이 메시지를 편집하세요.', '지금은 이 메시지를 편집할 수 없습니다.', '이 메시지로 되돌릴 수 없습니다. 편집 내용은 보존되었습니다.', '편집한 메시지를 보낼 수 없습니다. 편집 내용은 보존되었습니다.'],
  de: ['Warte, bis der aktuelle Zug abgeschlossen ist, bevor du diese Nachricht bearbeitest.', 'Diese Nachricht kann derzeit nicht bearbeitet werden.', 'Die Unterhaltung konnte nicht auf diese Nachricht zurückgesetzt werden. Deine Änderungen wurden beibehalten.', 'Die bearbeitete Nachricht konnte nicht gesendet werden. Deine Änderungen wurden beibehalten.'],
  es: ['Espera a que termine el turno actual antes de editar este mensaje.', 'Este mensaje no se puede editar ahora.', 'No se pudo volver a este mensaje. Tu edición se conservó.', 'No se pudo enviar el mensaje editado. Tu edición se conservó.'],
  ru: ['Дождитесь завершения текущего хода, прежде чем редактировать это сообщение.', 'Сейчас это сообщение нельзя отредактировать.', 'Не удалось вернуться к этому сообщению. Ваши изменения сохранены.', 'Не удалось отправить отредактированное сообщение. Ваши изменения сохранены.'],
  vi: ['Hãy chờ lượt hiện tại kết thúc trước khi sửa tin nhắn này.', 'Hiện chưa thể sửa tin nhắn này.', 'Không thể quay lại tin nhắn này. Nội dung bạn sửa vẫn được giữ lại.', 'Không thể gửi tin nhắn đã sửa. Nội dung bạn sửa vẫn được giữ lại.'],
  'pt-BR': ['Aguarde o fim do turno atual antes de editar esta mensagem.', 'Esta mensagem não pode ser editada no momento.', 'Não foi possível voltar a esta mensagem. Sua edição foi preservada.', 'Não foi possível enviar a mensagem editada. Sua edição foi preservada.'],
  tr: ['Bu mesajı düzenlemeden önce mevcut turun bitmesini bekleyin.', 'Bu mesaj şu anda düzenlenemiyor.', 'Bu mesaja geri dönülemedi. Düzenlemeniz korundu.', 'Düzenlenen mesaj gönderilemedi. Düzenlemeniz korundu.'],
  th: ['รอให้รอบปัจจุบันเสร็จสิ้นก่อนแก้ไขข้อความนี้', 'ไม่สามารถแก้ไขข้อความนี้ได้ในขณะนี้', 'ไม่สามารถย้อนกลับมาที่ข้อความนี้ได้ การแก้ไขของคุณยังคงอยู่', 'ไม่สามารถส่งข้อความที่แก้ไขแล้วได้ การแก้ไขของคุณยังคงอยู่']
};
const parentAgentMessages = [
  'Message from parent agent',
  'From parent agent'
];
const parentAgentTranslations = {
  fr: ['Message de l’agent parent', 'De l’agent parent'],
  ja: ['親エージェントからのメッセージ', '親エージェントより'],
  ko: ['상위 에이전트의 메시지', '상위 에이전트로부터'],
  de: ['Nachricht vom übergeordneten Agenten', 'Vom übergeordneten Agenten'],
  es: ['Mensaje del agente padre', 'Del agente padre'],
  ru: ['Сообщение от родительского агента', 'От родительского агента'],
  vi: ['Tin nhắn từ agent gốc', 'Từ agent gốc'],
  'pt-BR': ['Mensagem do agente pai', 'Do agente pai'],
  tr: ['Üst ajandan mesaj', 'Üst ajandan'],
  th: ['ข้อความจากเอเจนต์หลัก', 'จากเอเจนต์หลัก']
};
const wave1ContextMessages = [
  'Context view mode',
  'Rows',
  'Treemap',
  'All categories',
  'Copy Handoff',
  'Copied handoff',
  'Rehydrate snapshot',
  'No handoff context available',
  'Possible stream stall',
  'Copy diagnostics'
];
const wave1ContextTranslations = {
  fr: ['Mode d’affichage du contexte', 'Liste', 'Treemap', 'Toutes les catégories', 'Copier le relais', 'Relais copié', 'Instantané de réhydratation', 'Aucun contexte de relais disponible', 'Blocage de flux possible', 'Copier le diagnostic'],
  ja: ['コンテキスト表示モード', 'リスト', 'ツリーマップ', '全カテゴリ', '引き継ぎをコピー', '引き継ぎをコピーしました', 'コンテキスト復元スナップショット', '引き継ぎコンテキストがありません', 'ストリーム停止の可能性', '診断情報をコピー'],
  ko: ['컨텍스트 보기 모드', '목록', '트리맵', '전체 항목', '인수인계 복사', '인수인계 복사됨', '컨텍스트 복원 스냅샷', '인수인계 컨텍스트가 없습니다', '스트림 지연 가능성', '진단 정보 복사'],
  de: ['Kontext-Ansichtsmodus', 'Liste', 'Treemap', 'Alle Kategorien', 'Übergabe kopieren', 'Übergabe kopiert', 'Rehydrierungs-Snapshot', 'Kein Übergabekontext verfügbar', 'Möglicher Stream-Stillstand', 'Diagnose kopieren'],
  es: ['Modo de vista de contexto', 'Lista', 'Mapa de árbol', 'Todas las categorías', 'Copiar relevo', 'Relevo copiado', 'Instantánea de rehidratación', 'Sin contexto de relevo disponible', 'Posible bloqueo de transmisión', 'Copiar diagnóstico'],
  ru: ['Режим просмотра контекста', 'Список', 'Карта блоков', 'Все категории', 'Копировать сводку', 'Сводка скопирована', 'Снимок восстановления', 'Нет контекста для передачи', 'Возможна остановка потока', 'Копировать диагностику'],
  vi: ['Chế độ xem ngữ cảnh', 'Danh sách', 'Biểu đồ ô', 'Tất cả mục', 'Sao chép bàn giao', 'Đã sao chép bàn giao', 'Ảnh chụp khôi phục', 'Chưa có ngữ cảnh bàn giao', 'Có thể luồng bị treo', 'Sao chép chẩn đoán'],
  'pt-BR': ['Modo de visualização de contexto', 'Lista', 'Mapa em árvore', 'Todas as categorias', 'Copiar resumo', 'Resumo copiado', 'Instantâneo de reidratação', 'Sem contexto de resumo disponível', 'Possível travamento do fluxo', 'Copiar diagnóstico'],
  tr: ['Bağlam görünüm modu', 'Liste', 'Ağaç haritası', 'Tüm kategoriler', 'Devir özetini kopyala', 'Devir özeti kopyalandı', 'Yeniden yükleme anlık görüntüsü', 'Devir bağlamı yok', 'Olası akış takılması', 'Tanılamayı kopyala'],
  th: ['โหมดแสดงผลบริบท', 'รายการ', 'แผนผังสัดส่วน', 'ทุกหมวดหมู่', 'คัดลอกสรุปส่งต่อ', 'คัดลอกสรุปส่งต่อแล้ว', 'ภาพรวมกู้คืนบริบท', 'ยังไม่มีข้อมูลบริบทสำหรับส่งต่อ', 'อาจเกิดอาการสตรีมค้าง', 'คัดลอกข้อมูลวินิจฉัย']
};
const packs = Object.fromEntries(Object.entries({ fr, ja, ko, de, es, ru, vi, 'pt-BR': ptBR, tr, th }).map(([language, pack]) => [language, {
  ...pack,
  entries: {
    ...pack.entries,
    ...Object.fromEntries(linkMenuMessages.map((key, index) => [key, linkMenuTranslations[language][index]])),
    ...Object.fromEntries(parentAgentMessages.map((key, index) => [key, parentAgentTranslations[language][index]]))
  },
  patterns: [
    ...accountVerifyPatterns[language],
    ...(Array.isArray(pack.patterns) ? pack.patterns : [])
  ],
  uiEntries: {
    ...pack.uiEntries,
    ...Object.fromEntries(messageEditMessages.map((key, index) => [key, messageEditTranslations[language][index]])),
    ...Object.fromEntries(monitorMessages.map((key, index) => [key, monitorTranslations[language][index]])),
    'Show local Codex quota': codexQuotaTranslations[language][0],
    'Show remaining 5-hour and weekly quota for local Codex in Overview.': codexQuotaTranslations[language][1],
    ...Object.fromEntries(externalWorkerMessages.map((key, index) => [key, externalWorkerTranslations[language][index]])),
    'Bundled conversation rules': bundledRulesTranslations[language][0],
    'Control the bundled Agy Kit rules. Restart Antigravity and open a new conversation to apply changes.': bundledRulesTranslations[language][1],
    ...Object.fromEntries(accountSwitchMessages.map((key, index) => [key, accountSwitchTranslations[language][index]])),
    ...Object.fromEntries(accountVerifyMessages.map((key, index) => [key, accountVerifyTranslations[language][index]])),
    ...Object.fromEntries(streamStallMessages.map((key, index) => [key, streamStallTranslations[language][index]])),
    ...Object.fromEntries(convContextMenuMessages.map((key, index) => [key, convContextMenuTranslations[language][index]])),
    ...Object.fromEntries(wave1ContextMessages.map((key, index) => [key, wave1ContextTranslations[language][index]]))
  }
}]));

export function matchLocale(raw) {
  const tag = String(raw || '').split(/[.@]/)[0].trim().replaceAll('_', '-').toLowerCase();
  if (/^zh(?:-|$)/.test(tag)) return /^zh-(?:hant|tw|hk|mo)(?:-|$)/.test(tag) ? 'zh-TW' : 'zh-CN';
  const language = tag.split('-')[0];
  if (language === 'pt') return 'pt-BR';
  return SUPPORTED_LANGUAGES.includes(language) ? language : 'en';
}

export function getLocalePack(language) {
  return Object.hasOwn(packs, language) ? packs[language] : null;
}
