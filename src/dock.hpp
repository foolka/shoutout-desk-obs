#pragma once
#include <QWidget>
#include <QJsonObject>
#include <QJsonArray>
#include <QHash>
#include <QProcess>
#include <QLayout>
#include <QLockFile>
#include <QPointer>
#include <functional>
#include <memory>

class QLabel;
class QLineEdit;
class QComboBox;
class QCheckBox;
class QSlider;
class QPushButton;
class QToolButton;
class QTabWidget;
class QVBoxLayout;
class QDateEdit;
class QDockWidget;
class QMessageBox;
class QTimer;

class FlowLayout : public QLayout {
public:
    explicit FlowLayout(QWidget *parent = nullptr);
    ~FlowLayout() override;
    void addItem(QLayoutItem *item) override;
    int count() const override;
    QLayoutItem *itemAt(int index) const override;
    QLayoutItem *takeAt(int index) override;
    Qt::Orientations expandingDirections() const override;
    bool hasHeightForWidth() const override;
    int heightForWidth(int width) const override;
    QSize minimumSize() const override;
    QSize sizeHint() const override;
    void setGeometry(const QRect &rect) override;
private:
    int arrange(const QRect &rect, bool test) const;
    QList<QLayoutItem *> items;
};

class ShoutoutDock : public QWidget {
    friend class ShoutoutDockTest;
public:
    ShoutoutDock(QString dataRoot, QString profileRoot, bool preview = false, QWidget *parent = nullptr);
    ~ShoutoutDock() override;
    void stop();
    std::function<void(const QJsonArray&)> recoverSources;
protected:
    void resizeEvent(QResizeEvent *event) override;
private:
    QString dataRoot, profileRoot, language;
    bool preview = false, stopped = false, painting = false;
    bool authNotified = false;
    QPointer<QMessageBox> authWarning;
    QTimer *authNoticeTimer = nullptr;
    QProcess *worker = nullptr;
    QProcess *diagnosticProcess = nullptr;
    bool diagnosticBusy = false;
    QJsonObject diagnosticPending;
    QComboBox *diagnosticPeriod = nullptr;
    QPushButton *diagnosticSend = nullptr;
    QLabel *diagnosticResult = nullptr;
    QTimer *workerRetryTimer = nullptr;
    bool workerReady = false, workerInitialized = false;
    int workerRestarts = 0;
    qint64 workerStartedAt = 0, workerLastReply = 0;
    QString workerProblem;
    QByteArray workerStderr;
    std::unique_ptr<QLockFile> lock;
    QByteArray buffer;
    qint64 requestId = 0;
    QHash<qint64, std::function<void(QJsonValue)>> callbacks;
    QJsonObject state, words;
    QLabel *connection = nullptr, *accountLabel = nullptr, *summary = nullptr, *notice = nullptr;
    QLabel *queueLabel = nullptr;
    QLabel *hoursLabel = nullptr, *codeLabel = nullptr, *authLabel = nullptr, *versionLabel = nullptr;
    QCheckBox *enabled = nullptr, *resetAfterLongClose = nullptr, *raidShoutouts = nullptr, *autoUpdates = nullptr;
    QCheckBox *raidChat = nullptr;
    QCheckBox *raidCategories = nullptr;
    QCheckBox *raidFollowers = nullptr;
    QPushButton *updateBanner = nullptr;
    QPushButton *profileReviewButton = nullptr;
    QJsonObject profileReview;
    bool awaitingReviewReply = false;
    void showProfileReview();
    QTabWidget *tabs = nullptr;
    QLineEdit *addEdit = nullptr, *search = nullptr, *historySearch = nullptr, *clientEdit = nullptr;
    QComboBox *sort = nullptr, *languages = nullptr, *provider = nullptr;
    QWidget *directSettings = nullptr, *botSettings = nullptr;
    QLineEdit *botPath = nullptr;
    QDateEdit *since = nullptr;
    QSlider *hours = nullptr;
    QWidget *peopleBox = nullptr, *historyBox = nullptr;
    FlowLayout *peopleLayout = nullptr;
    QVBoxLayout *historyLayout = nullptr;
    QPushButton *loginButton = nullptr, *logoutButton = nullptr, *openAuthButton = nullptr;
    QToolButton *dockToggle = nullptr;
    int historyLimit = 40;
    QString peopleSignature, historySignature;
    void loadLanguage();
    QString t(const char *key) const;
    void build();
    void startWorker();
    void sendDiagnostics();
    void runDiagnostics(const QString &mode, const QJsonObject &input, std::function<void(QJsonObject)> callback);
    void workerFailed(const QString &message, const QString &reason, int code = 0, bool retry = true);
    void checkWorker();
    void renderQueue();
    void command(const QString &method, QJsonObject params = {}, std::function<void(QJsonValue)> callback = {});
    void readWorker();
    void render();
    void renderPeople();
    void renderHistory();
    void showError(const QString &message);
    void checkAuthNotice();
    void showAuthNotice();
    QDockWidget *hostDock() const;
    void toggleDocking();
    void updateDockButton();
    void setupBot(const QString &path);
    void openUrl(const QString &url);
    QIcon icon(const QString &name) const;
    QToolButton *tool(const QString &name, const QString &tooltip);
    QPushButton *button(const QString &label, const QString &symbol = {});
    void clearLayout(QLayout *layout);
};
