#import <Cocoa/Cocoa.h>
#import <signal.h>
#import <unistd.h>
#import <sys/file.h>
#import <fcntl.h>

static NSString *const reopenNotification = @"local.jieti.team.reopen";

@interface Launcher : NSObject <NSApplicationDelegate>
@property(strong) NSWindow *window;
@property(strong) NSTextField *status;
@property(strong) NSButton *openButton;
@property(strong) NSTask *task;
@property(strong) NSPipe *control;
@property BOOL ready, quitting;
@end

@implementation Launcher
- (void)show {
    [NSApp activateIgnoringOtherApps:YES];
    [self.window makeKeyAndOrderFront:nil];
}
- (void)openBook:(id)sender {
    if (!self.ready || !self.task.running) { [self show]; return; }
    if (![NSWorkspace.sharedWorkspace openURL:[NSURL URLWithString:@"http://127.0.0.1:8765/"]])
        self.status.stringValue = @"浏览器未打开，请手动访问 http://127.0.0.1:8765/";
}
- (BOOL)applicationShouldHandleReopen:(NSApplication *)app hasVisibleWindows:(BOOL)visible {
    [self show];
    [self openBook:nil];
    return NO;
}
- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)app { return YES; }
- (void)applicationWillTerminate:(NSNotification *)note {
    self.quitting = YES;
    [self.control.fileHandleForWriting closeFile];
    if (self.task.running) {
        [self.task terminate];
        for (int i=0; i<50 && self.task.running; i++) usleep(10000);
        if (self.task.running) kill(self.task.processIdentifier,SIGKILL);
    }
}
- (void)failed:(NSString *)message {
    self.ready = NO;
    self.status.stringValue = message;
    self.openButton.title = @"重新启动";
    self.openButton.action = @selector(start:);
    self.openButton.enabled = YES;
    [self show];
}
- (void)start:(id)sender {
    if (self.task.running) return;
    self.status.stringValue = @"正在启动本机服务…";
    self.openButton.enabled = NO;
    self.ready = NO;
    NSBundle *bundle = NSBundle.mainBundle;
    NSURL *node = [bundle URLForAuxiliaryExecutable:@"node"];
    NSString *script = [bundle pathForResource:@"service" ofType:@"js"];
    if (!node || !script) { [self failed:@"缺少运行文件，请重新完整解压应用。"]; return; }
    NSTask *task = [NSTask new];
    self.task = task;
    task.executableURL = node;
    task.arguments = @[script,@(getpid()).stringValue];
    NSMutableDictionary *env = NSProcessInfo.processInfo.environment.mutableCopy;
    [env removeObjectForKey:@"NODE_OPTIONS"];
    task.environment = env;
    self.control = [NSPipe pipe];
    task.standardInput = self.control;
    NSPipe *output = [NSPipe pipe];
    task.standardOutput = output;
    task.terminationHandler = ^(NSTask *ended) {
        dispatch_async(dispatch_get_main_queue(), ^{
            if (self.quitting || self.task != ended) return;
            NSString *message = @"本机服务意外停止，请重新启动。";
            switch (ended.terminationStatus) {
                case 20: message = @"端口 8765 正被占用。请先退出知库或旧版错题本，再点「重新启动」。"; break;
                case 21: message = @"系统拒绝监听本机端口 8765，请检查网络权限。"; break;
                case 1: case 23: message = @"服务加载失败，请检查版本并重新完整解压。"; break;
            }
            [self failed:message];
        });
    };
    NSError *error = nil;
    if (![task launchAndReturnError:&error]) {
        self.task = nil;
        [self failed:[@"无法启动运行环境。" stringByAppendingString:error.localizedDescription]];
        return;
    }
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED,0), ^{
        NSData *data = [output.fileHandleForReading readDataOfLength:6];
        if (![data isEqualToData:[@"READY\n" dataUsingEncoding:NSUTF8StringEncoding]]) return;
        dispatch_async(dispatch_get_main_queue(), ^{
            if (self.task != task || !task.running || self.quitting) return;
            self.ready = YES;
            self.status.stringValue = @"服务正在运行，可最小化此窗口。\nhttp://127.0.0.1:8765/";
            self.openButton.title = @"打开错题本";
            self.openButton.action = @selector(openBook:);
            self.openButton.enabled = YES;
            [self openBook:nil];
        });
    });
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 15*NSEC_PER_SEC), dispatch_get_main_queue(), ^{
        if (self.task == task && task.running && !self.ready) [task terminate];
    });
}
- (void)reopenCopy:(NSNotification *)note {
    if (!self.quitting) [self applicationShouldHandleReopen:NSApp hasVisibleWindows:YES];
}
- (void)applicationDidFinishLaunching:(NSNotification *)note {
    // Keep the lock for the app lifetime. The kernel releases it even after SIGKILL.
    NSString *path = [NSTemporaryDirectory() stringByAppendingPathComponent:@"local.jieti.team.lock"];
    int lock = open(path.fileSystemRepresentation, O_CREAT|O_RDWR|O_CLOEXEC|O_NOFOLLOW, 0600);
    NSDistributedNotificationCenter *center = NSDistributedNotificationCenter.defaultCenter;
    if (lock >= 0 && flock(lock, LOCK_EX|LOCK_NB) == -1 && errno == EWOULDBLOCK) {
        [center postNotificationName:reopenNotification object:nil userInfo:nil deliverImmediately:YES];
        [NSApp terminate:nil];
        return;
    }
    [center addObserver:self selector:@selector(reopenCopy:) name:reopenNotification object:nil
        suspensionBehavior:NSNotificationSuspensionBehaviorDeliverImmediately];
    NSMenu *menu = [NSMenu new], *appMenu = [NSMenu new];
    NSMenuItem *item = [menu addItemWithTitle:@"解题有方" action:nil keyEquivalent:@""];
    item.submenu = appMenu;
    [appMenu addItemWithTitle:@"打开错题本" action:@selector(openBook:) keyEquivalent:@"o"].target = self;
    [appMenu addItemWithTitle:@"退出解题有方" action:@selector(terminate:) keyEquivalent:@"q"];
    NSApp.mainMenu = menu;
    self.window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0,0,420,175)
        styleMask:NSWindowStyleMaskTitled|NSWindowStyleMaskClosable|NSWindowStyleMaskMiniaturizable
        backing:NSBackingStoreBuffered defer:NO];
    self.window.title = @"解题有方";
    self.window.releasedWhenClosed = NO;
    [self.window center];
    NSTextField *heading = [NSTextField labelWithString:@"家庭错题本"];
    heading.font = [NSFont boldSystemFontOfSize:19];
    heading.frame = NSMakeRect(24,126,370,27);
    self.status = [NSTextField wrappingLabelWithString:@""];
    self.status.frame = NSMakeRect(24,59,370,58);
    self.openButton = [NSButton buttonWithTitle:@"打开错题本" target:self action:@selector(openBook:)];
    self.openButton.frame = NSMakeRect(272,17,128,36);
    NSButton *quit = [NSButton buttonWithTitle:@"退出服务" target:NSApp action:@selector(terminate:)];
    quit.frame = NSMakeRect(155,17,115,36);
    for (NSView *v in @[heading,self.status,self.openButton,quit]) [self.window.contentView addSubview:v];
    [self show];
    [self start:nil];
}
@end
int main(void) {
    @autoreleasepool {
        NSApplication *app = [NSApplication sharedApplication];
        [app setActivationPolicy:NSApplicationActivationPolicyRegular];
        Launcher *delegate = [Launcher new];
        app.delegate = delegate;
        [app run];
        (void)delegate;
    }
    return 0;
}
