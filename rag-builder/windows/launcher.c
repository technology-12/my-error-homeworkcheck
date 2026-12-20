#define UNICODE
#include <windows.h>

static const WCHAR className[]=L"ZhikuLocalLauncher11";
static const WCHAR address[]=L"http://127.0.0.1:8766/";
static HWND statusLabel,action;
static HANDLE job,process,reader;
static BOOL ready;
static ULONGLONG deadline;
enum { OPEN=1, QUIT=2, POLL=3, REOPEN=WM_APP+1 };

static void stop(HWND window) {
    KillTimer(window,POLL);
    ready=FALSE;
    if(job) CloseHandle(job); // The job owns only this launcher's child processes.
    if(process) { WaitForSingleObject(process,2000); CloseHandle(process); }
    if(reader) CloseHandle(reader);
    job=process=reader=NULL;
}

static void failed(HWND window,const WCHAR *error) {
    stop(window);
    SetWindowTextW(statusLabel,error);
    SetWindowTextW(action,L"重新启动");
    EnableWindow(action,TRUE);
    ShowWindow(window,SW_RESTORE);
}

static void browse(void) {
    if(ready && WaitForSingleObject(process,0)==WAIT_TIMEOUT)
        ShellExecuteW(NULL,L"open",address,NULL,NULL,SW_SHOWNORMAL);
}

static void start(HWND window) {
    WCHAR exe[32768],dir[32768],cmd[]=L"python.exe -I -B -X utf8 app\\service.py";
    DWORD n=GetModuleFileNameW(NULL,dir,32768);
    SECURITY_ATTRIBUTES sa={sizeof(sa),NULL,TRUE};
    STARTUPINFOW si={sizeof(si)};
    PROCESS_INFORMATION pi={0};
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits={0};
    HANDLE writer=NULL,nullDevice=NULL;
    SetWindowTextW(statusLabel,L"正在启动本机知识库，请稍候…");
    EnableWindow(action,FALSE);
    if(!n || n>32730) goto error;
    while(n && dir[n-1]!=L'\\') --n;
    dir[n]=0;
    lstrcpyW(exe,dir);
    lstrcatW(exe,L"runtime\\python.exe");
    job=CreateJobObjectW(NULL,NULL);
    limits.BasicLimitInformation.LimitFlags=JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    if(!job || !SetInformationJobObject(job,JobObjectExtendedLimitInformation,&limits,sizeof(limits))) goto error;
    if(!CreatePipe(&reader,&writer,&sa,0) || !SetHandleInformation(reader,HANDLE_FLAG_INHERIT,0)) goto error;
    nullDevice=CreateFileW(L"NUL",GENERIC_READ|GENERIC_WRITE,FILE_SHARE_READ|FILE_SHARE_WRITE,&sa,OPEN_EXISTING,0,NULL);
    if(nullDevice==INVALID_HANDLE_VALUE) goto error;
    si.dwFlags=STARTF_USESTDHANDLES;
    si.hStdInput=si.hStdError=nullDevice;
    si.hStdOutput=writer;
    if(!CreateProcessW(exe,cmd,NULL,NULL,TRUE,CREATE_NO_WINDOW|CREATE_SUSPENDED,NULL,dir,&si,&pi)) goto error;
    process=pi.hProcess;
    if(!AssignProcessToJobObject(job,process) || ResumeThread(pi.hThread)==(DWORD)-1){
        TerminateProcess(process,1);
        CloseHandle(pi.hThread);
        goto error;
    }
    CloseHandle(pi.hThread);
    CloseHandle(writer);
    CloseHandle(nullDevice);
    deadline=GetTickCount64()+45000;
    SetTimer(window,POLL,100,NULL);
    return;
error:
    if(writer) CloseHandle(writer);
    if(nullDevice && nullDevice!=INVALID_HANDLE_VALUE) CloseHandle(nullDevice);
    failed(window,L"无法启动内置运行环境。请完整解压到本地短路径，保留 app 和 runtime 文件夹。");
}

static void poll(HWND window) {
    if(!process) return;
    if(WaitForSingleObject(process,0)==WAIT_OBJECT_0){
        DWORD code=0;
        GetExitCodeProcess(process,&code);
        const WCHAR *error=L"服务已停止。请确认文件完整，或运行随包自检。";
        if(code==20) error=L"端口 8766 已被占用，请关闭占用该端口的程序后重试。";
        if(code==21) error=L"无法监听端口 8766，请检查网络权限。";
        if(code==24) error=L"无法读写知库数据，请检查磁盘空间和本机文件权限。";
        failed(window,error);
        return;
    }
    char buf[512]={0};
    DWORD avail=0,count=0;
    if(PeekNamedPipe(reader,NULL,0,NULL,&avail,NULL) && avail &&
       ReadFile(reader,buf,min(avail,sizeof(buf)-1),&count,NULL) && !ready && strstr(buf,"READY")){
        ready=TRUE;
        SetWindowTextW(statusLabel,L"知库已启动，可最小化此窗口。\r\nhttp://127.0.0.1:8766/");
        SetWindowTextW(action,L"打开知识库");
        EnableWindow(action,TRUE);
        browse();
    }
    if(!ready && GetTickCount64()>deadline) failed(window,L"启动超时，请确认完整解压后重新启动。");
}

static LRESULT CALLBACK handler(HWND w,UINT msg,WPARAM wp,LPARAM lp) {
    switch(msg){
    case WM_CREATE:{
        statusLabel=CreateWindowW(L"STATIC",L"",WS_CHILD|WS_VISIBLE,24,22,410,68,w,NULL,NULL,NULL);
        action=CreateWindowW(L"BUTTON",L"打开知识库",WS_VISIBLE|WS_CHILD|WS_TABSTOP,286,98,143,35,w,(HMENU)OPEN,NULL,NULL);
        HWND quit=CreateWindowW(L"BUTTON",L"退出服务",WS_VISIBLE|WS_CHILD|WS_TABSTOP,150,98,118,35,w,(HMENU)QUIT,NULL,NULL);
        HFONT font=CreateFontW(-17,0,0,0,FW_NORMAL,0,0,0,DEFAULT_CHARSET,0,0,0,0,L"Microsoft YaHei UI");
        SendMessageW(statusLabel,WM_SETFONT,(WPARAM)font,TRUE);
        SendMessageW(action,WM_SETFONT,(WPARAM)font,TRUE);
        SendMessageW(quit,WM_SETFONT,(WPARAM)font,TRUE);
        return 0;
    }
    case REOPEN: ShowWindow(w,SW_RESTORE); SetForegroundWindow(w); browse(); return 0;
    case WM_TIMER: poll(w); return 0;
    case WM_COMMAND:
        if(LOWORD(wp)==QUIT) DestroyWindow(w);
        else if(LOWORD(wp)==OPEN){ if(ready) browse(); else if(!process) start(w); }
        return 0;
    case WM_DESTROY: stop(w); PostQuitMessage(0); return 0;
    }
    return DefWindowProcW(w,msg,wp,lp);
}

int WINAPI WinMain(HINSTANCE instance,HINSTANCE prev,LPSTR args,int show) {
    HANDLE mutex=CreateMutexW(NULL,FALSE,L"Local\\ZhikuTeamLauncher11");
    if(mutex && GetLastError()==ERROR_ALREADY_EXISTS){
        HWND other=FindWindowW(className,NULL);
        if(other) PostMessageW(other,REOPEN,0,0);
        return 0;
    }
    WNDCLASSW wc={0};
    wc.lpfnWndProc=handler; wc.hInstance=instance; wc.lpszClassName=className;
    wc.hCursor=LoadCursorW(NULL,IDC_ARROW); wc.hbrBackground=(HBRUSH)(COLOR_BTNFACE+1);
    if(!RegisterClassW(&wc)) return 1;
    HWND w=CreateWindowW(className,L"知库 · 家庭知识库 1.1",WS_CAPTION|WS_SYSMENU|WS_MINIMIZEBOX,
                         CW_USEDEFAULT,CW_USEDEFAULT,470,205,NULL,NULL,instance,NULL);
    if(!w) return 1;
    ShowWindow(w,SW_SHOW);
    start(w);
    MSG msg;
    while(GetMessageW(&msg,NULL,0,0)>0){
        if(!IsDialogMessageW(w,&msg)){TranslateMessage(&msg);DispatchMessageW(&msg);}
    }
    return 0;
}
