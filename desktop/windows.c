#define UNICODE
#include <windows.h>
static const WCHAR title[]=L"解题有方 · 正在运行";
static void openBook(void) {
    ShellExecuteW(NULL,L"open",L"http://127.0.0.1:8765/",NULL,NULL,SW_SHOWNORMAL);
}
int WINAPI WinMain(HINSTANCE instance,HINSTANCE prev,LPSTR args,int show){
    HANDLE mutex=CreateMutexW(NULL,FALSE,L"Local\\JietiTeamLauncher");
    if(mutex && GetLastError()==ERROR_ALREADY_EXISTS){
        HWND window=FindWindowW(L"#32770",title);
        if(window) { ShowWindow(window,SW_RESTORE); SetForegroundWindow(window); openBook(); }
        return 0;
    }
    WCHAR dir[32768], exe[32768], cmd[]=L"node.exe service.js";
    DWORD n=GetModuleFileNameW(NULL,dir,32768);
    if(!n || n>32730) return 1;
    while(n && dir[n-1]!=L'\\') --n;
    dir[n]=0;
    lstrcpyW(exe,dir);
    lstrcatW(exe,L"runtime\\node.exe");
    STARTUPINFOW si={sizeof(si)};
    PROCESS_INFORMATION pi={0};
    HANDLE job=CreateJobObjectW(NULL,NULL);
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits={0};
    limits.BasicLimitInformation.LimitFlags=JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    SetEnvironmentVariableW(L"NODE_OPTIONS",NULL);
    SECURITY_ATTRIBUTES sa={sizeof(sa),NULL,TRUE};
    HANDLE reader,writer;
    const WCHAR *error=L"无法加载运行环境，请完整解压 Windows 版并保留所有文件。";
    if(!CreatePipe(&reader,&writer,&sa,0)) goto fail;
    SetHandleInformation(reader,HANDLE_FLAG_INHERIT,0);
    si.dwFlags=STARTF_USESTDHANDLES;
    si.hStdOutput=writer;
    si.hStdInput=si.hStdError=CreateFileW(L"NUL",GENERIC_READ|GENERIC_WRITE,
        FILE_SHARE_READ|FILE_SHARE_WRITE,&sa,OPEN_EXISTING,0,NULL);
    if(!job || !SetInformationJobObject(job,JobObjectExtendedLimitInformation,&limits,sizeof(limits)) ||
       !CreateProcessW(exe,cmd,NULL,NULL,TRUE,CREATE_NO_WINDOW|CREATE_SUSPENDED,NULL,dir,&si,&pi)) goto fail;
    CloseHandle(writer);
    if(!AssignProcessToJobObject(job,pi.hProcess)){
        TerminateProcess(pi.hProcess,1);
        error=L"系统无法管理后台服务，请检查应用运行权限。";
        goto fail;
    }
    ResumeThread(pi.hThread);
    CloseHandle(pi.hThread);
    for(int i=0;i<300;i++){
        DWORD count=0,code=0;
        char data[7]={0};
        if(WaitForSingleObject(pi.hProcess,50)==WAIT_OBJECT_0){
            GetExitCodeProcess(pi.hProcess,&code);
            if(code==20) error=L"端口 8765 已被占用，请先退出知库或旧版错题本再试。";
            if(code==21) error=L"系统拒绝监听本机端口 8765，请检查网络权限。";
            goto fail;
        }
        if(PeekNamedPipe(reader,data,6,&count,NULL,NULL) && count==6 && !lstrcmpA(data,"READY\n")){
            openBook();
            MessageBoxW(NULL,L"请在浏览器使用 http://127.0.0.1:8765/\n使用期间请保留此窗口。点击「确定」将退出服务。",title,MB_OK|MB_ICONINFORMATION);
            CloseHandle(job);
            WaitForSingleObject(pi.hProcess,2000);
            return 0;
        }
    }
    error=L"等待本机服务启动超时，请重新打开。";
fail:
    if(job) CloseHandle(job);
    MessageBoxW(NULL,error,L"解题有方",MB_ICONERROR);
    return 1;
}
