using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace VoletProfaluxPcApp
{
    internal static class Program
    {
        private const string MutexName = "Global\\VoletProfaluxPcApp_SingleInstance_v1";
        private const string DefaultEspHost = "http://volet.local";

        [STAThread]
        private static void Main(string[] args)
        {
            ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072 | SecurityProtocolType.Tls12;
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            bool createdNew;
            using (Mutex mutex = new Mutex(true, MutexName, out createdNew))
            {
                if (!createdNew)
                {
                    // Une instance tourne déjà : on rouvre simplement la fenêtre web sur son port actif.
                    int existingPort = ConfigStore.ReadActivePort();
                    if (existingPort > 0)
                    {
                        BrowserLauncher.OpenAppWindow(string.Format("http://127.0.0.1:{0}", existingPort));
                    }
                    else
                    {
                        MessageBox.Show(
                            "Volet Profalux est déjà en cours d'exécution dans la barre des tâches (zone de notification).",
                            "Volet Profalux",
                            MessageBoxButtons.OK,
                            MessageBoxIcon.Information);
                    }
                    return;
                }

                try
                {
                    using (VoletTrayApplicationContext context = new VoletTrayApplicationContext())
                    {
                        Application.Run(context);
                    }
                }
                catch (Exception ex)
                {
                    MessageBox.Show(
                        string.Format("Erreur fatale lors du démarrage de Volet Profalux :\n\n{0}", ex.Message),
                        "Volet Profalux — Erreur",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error);
                }
            }
        }
    }

    internal static class ConfigStore
    {
        private const string DefaultHost = "http://volet.local";

        public static string GetAppDataDir()
        {
            string appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
            string dir = Path.Combine(appData, "VoletProfalux");
            if (!Directory.Exists(dir))
            {
                Directory.CreateDirectory(dir);
            }
            return dir;
        }

        public static string GetHostFilePath()
        {
            return Path.Combine(GetAppDataDir(), "host.txt");
        }

        public static string GetPortFilePath()
        {
            return Path.Combine(GetAppDataDir(), "port.txt");
        }

        public static string NormalizeHost(string raw)
        {
            if (string.IsNullOrWhiteSpace(raw))
            {
                return DefaultHost;
            }
            string trimmed = raw.Trim();
            if (!trimmed.StartsWith("http://", StringComparison.OrdinalIgnoreCase) &&
                !trimmed.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
            {
                trimmed = "http://" + trimmed;
            }
            while (trimmed.EndsWith("/"))
            {
                trimmed = trimmed.Substring(0, trimmed.Length - 1);
            }
            return string.IsNullOrEmpty(trimmed) ? DefaultHost : trimmed;
        }

        public static string LoadHost()
        {
            try
            {
                string path = GetHostFilePath();
                if (File.Exists(path))
                {
                    string content = File.ReadAllText(path, Encoding.UTF8);
                    return NormalizeHost(content);
                }
            }
            catch
            {
                // Fallback sur l'adresse par défaut
            }
            return DefaultHost;
        }

        public static void SaveHost(string host)
        {
            string normalized = NormalizeHost(host);
            File.WriteAllText(GetHostFilePath(), normalized, Encoding.UTF8);
        }

        public static void SaveActivePort(int port)
        {
            try
            {
                File.WriteAllText(GetPortFilePath(), port.ToString(), Encoding.UTF8);
            }
            catch
            {
                // Ignorer les erreurs non critiques d'écriture du fichier port
            }
        }

        public static int ReadActivePort()
        {
            try
            {
                string path = GetPortFilePath();
                if (File.Exists(path))
                {
                    int port;
                    if (int.TryParse(File.ReadAllText(path, Encoding.UTF8).Trim(), out port) && port > 0 && port <= 65535)
                    {
                        return port;
                    }
                }
            }
            catch
            {
            }
            return 0;
        }

        public static void ClearActivePort()
        {
            try
            {
                string path = GetPortFilePath();
                if (File.Exists(path))
                {
                    File.Delete(path);
                }
            }
            catch
            {
            }
        }
    }

    internal static class BrowserLauncher
    {
        public static void OpenAppWindow(string url)
        {
            string browserPath = FindChromiumBrowser();
            if (!string.IsNullOrEmpty(browserPath))
            {
                try
                {
                    ProcessStartInfo psi = new ProcessStartInfo();
                    psi.FileName = browserPath;
                    psi.Arguments = string.Format("--app={0} --window-size=1120,760", url);
                    psi.UseShellExecute = false;
                    Process.Start(psi);
                    return;
                }
                catch
                {
                    // Fallback sur le navigateur par défaut ci-dessous
                }
            }

            try
            {
                ProcessStartInfo fallback = new ProcessStartInfo();
                fallback.FileName = url;
                fallback.UseShellExecute = true;
                Process.Start(fallback);
            }
            catch (Exception ex)
            {
                MessageBox.Show(
                    string.Format("Impossible d'ouvrir le navigateur sur {0} :\n{1}", url, ex.Message),
                    "Volet Profalux",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Warning);
            }
        }

        private static string FindChromiumBrowser()
        {
            string programFiles = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string programFilesX86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
            string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);

            string[] candidates = new string[]
            {
                // Microsoft Edge (prioritaire sous Windows)
                Path.Combine(programFilesX86, "Microsoft", "Edge", "Application", "msedge.exe"),
                Path.Combine(programFiles, "Microsoft", "Edge", "Application", "msedge.exe"),
                Path.Combine(localAppData, "Microsoft", "Edge", "Application", "msedge.exe"),
                // Google Chrome
                Path.Combine(programFiles, "Google", "Chrome", "Application", "chrome.exe"),
                Path.Combine(programFilesX86, "Google", "Chrome", "Application", "chrome.exe"),
                Path.Combine(localAppData, "Google", "Chrome", "Application", "chrome.exe"),
                // Brave Browser
                Path.Combine(programFiles, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
                Path.Combine(programFilesX86, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
                Path.Combine(localAppData, "BraveSoftware", "Brave-Browser", "Application", "brave.exe")
            };

            for (int i = 0; i < candidates.Length; i++)
            {
                if (!string.IsNullOrEmpty(candidates[i]) && File.Exists(candidates[i]))
                {
                    return candidates[i];
                }
            }

            // Recherche dans le PATH système en dernier recours
            string[] exeNames = new string[] { "msedge.exe", "chrome.exe", "brave.exe" };
            string pathEnv = Environment.GetEnvironmentVariable("PATH");
            if (!string.IsNullOrEmpty(pathEnv))
            {
                string[] dirs = pathEnv.Split(Path.PathSeparator);
                for (int e = 0; e < exeNames.Length; e++)
                {
                    for (int d = 0; d < dirs.Length; d++)
                    {
                        try
                        {
                            string candidate = Path.Combine(dirs[d].Trim(), exeNames[e]);
                            if (File.Exists(candidate))
                            {
                                return candidate;
                            }
                        }
                        catch
                        {
                        }
                    }
                }
            }

            return null;
        }
    }

    internal static class TrayIconFactory
    {
        [DllImport("user32.dll", CharSet = CharSet.Auto)]
        private static extern bool DestroyIcon(IntPtr handle);

        public static Icon CreateVoletIcon()
        {
            using (Bitmap bmp = new Bitmap(32, 32))
            {
                using (Graphics g = Graphics.FromImage(bmp))
                {
                    g.SmoothingMode = SmoothingMode.AntiAlias;
                    g.Clear(Color.Transparent);

                    // Fond arrondi bleu nuit / indigo
                    using (GraphicsPath bgPath = CreateRoundedRect(new Rectangle(1, 1, 30, 30), 7))
                    using (LinearGradientBrush bgBrush = new LinearGradientBrush(
                        new Rectangle(0, 0, 32, 32),
                        Color.FromArgb(30, 58, 138),
                        Color.FromArgb(15, 23, 42),
                        LinearGradientMode.Vertical))
                    {
                        g.FillPath(bgBrush, bgPath);
                        using (Pen borderPen = new Pen(Color.FromArgb(96, 165, 250), 1.5f))
                        {
                            g.DrawPath(borderPen, bgPath);
                        }
                    }

                    // Cadre de fenêtre
                    using (Pen framePen = new Pen(Color.FromArgb(226, 232, 240), 1.5f))
                    {
                        g.DrawRectangle(framePen, 6, 6, 20, 20);
                    }

                    // Lames du volet roulant (partie haute)
                    using (SolidBrush slatBrush = new SolidBrush(Color.FromArgb(248, 250, 252)))
                    {
                        g.FillRectangle(slatBrush, 8, 8, 16, 2.5f);
                        g.FillRectangle(slatBrush, 8, 12, 16, 2.5f);
                        g.FillRectangle(slatBrush, 8, 16, 16, 2.5f);
                    }

                    // Petit soleil doré en bas de la fenêtre
                    using (SolidBrush sunBrush = new SolidBrush(Color.FromArgb(250, 204, 21)))
                    {
                        g.FillEllipse(sunBrush, 12, 20, 8, 5);
                    }
                }

                IntPtr hIcon = bmp.GetHicon();
                try
                {
                    Icon rawIcon = Icon.FromHandle(hIcon);
                    return (Icon)rawIcon.Clone();
                }
                finally
                {
                    DestroyIcon(hIcon);
                }
            }
        }

        private static GraphicsPath CreateRoundedRect(Rectangle bounds, int radius)
        {
            int d = radius * 2;
            GraphicsPath path = new GraphicsPath();
            path.AddArc(bounds.X, bounds.Y, d, d, 180, 90);
            path.AddArc(bounds.Right - d, bounds.Y, d, d, 270, 90);
            path.AddArc(bounds.Right - d, bounds.Bottom - d, d, d, 0, 90);
            path.AddArc(bounds.X, bounds.Bottom - d, d, d, 90, 90);
            path.CloseFigure();
            return path;
        }
    }

    internal sealed class LocalWebServer : IDisposable
    {
        private readonly HttpListener _listener;
        private readonly HttpClient _httpClient;
        private readonly string _mobileAppDir;
        private readonly Dictionary<string, string> _embeddedResources;
        private readonly Thread _listenerThread;
        private volatile bool _running;

        public int Port { get; private set; }
        public string BaseUrl { get { return string.Format("http://127.0.0.1:{0}", Port); } }

        public LocalWebServer()
        {
            Port = FindFreeTcpPort();
            _mobileAppDir = ResolveMobileAppDirectory();
            _embeddedResources = IndexEmbeddedResources();

            HttpClientHandler handler = new HttpClientHandler();
            handler.AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate;
            _httpClient = new HttpClient(handler);
            _httpClient.Timeout = TimeSpan.FromSeconds(8);

            _listener = new HttpListener();
            _listener.Prefixes.Add(string.Format("http://127.0.0.1:{0}/", Port));
            _listener.Start();
            _running = true;

            _listenerThread = new Thread(ListenLoop);
            _listenerThread.IsBackground = true;
            _listenerThread.Name = "VoletProfalux-HttpServer";
            _listenerThread.Start();
        }

        private static int FindFreeTcpPort()
        {
            TcpListener tcp = new TcpListener(IPAddress.Loopback, 0);
            try
            {
                tcp.Start();
                IPEndPoint endpoint = (IPEndPoint)tcp.LocalEndpoint;
                return endpoint.Port;
            }
            finally
            {
                tcp.Stop();
            }
        }

        private static string ResolveMobileAppDirectory()
        {
            string exeDir = AppDomain.CurrentDomain.BaseDirectory;
            string[] candidates = new string[]
            {
                Path.GetFullPath(Path.Combine(exeDir, "..", "..", "mobile-app")),
                Path.GetFullPath(Path.Combine(exeDir, "mobile-app")),
                Path.GetFullPath(Path.Combine(exeDir, "..", "mobile-app"))
            };

            for (int i = 0; i < candidates.Length; i++)
            {
                if (Directory.Exists(candidates[i]) && File.Exists(Path.Combine(candidates[i], "index.html")))
                {
                    return candidates[i];
                }
            }
            return null;
        }

        private static Dictionary<string, string> IndexEmbeddedResources()
        {
            Dictionary<string, string> map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            Assembly asm = Assembly.GetExecutingAssembly();
            string[] names = asm.GetManifestResourceNames();
            for (int i = 0; i < names.Length; i++)
            {
                string name = names[i];
                if (name.StartsWith("mobile-app/", StringComparison.OrdinalIgnoreCase))
                {
                    string rel = name.Substring("mobile-app/".Length);
                    map[rel] = name;
                }
            }
            return map;
        }

        private void ListenLoop()
        {
            while (_running)
            {
                try
                {
                    HttpListenerContext ctx = _listener.GetContext();
                    ThreadPool.QueueUserWorkItem(HandleRequestSafe, ctx);
                }
                catch (HttpListenerException)
                {
                    if (!_running) break;
                }
                catch (ObjectDisposedException)
                {
                    break;
                }
                catch
                {
                    if (!_running) break;
                }
            }
        }

        private void HandleRequestSafe(object state)
        {
            HttpListenerContext ctx = (HttpListenerContext)state;
            try
            {
                HandleRequest(ctx);
            }
            catch (Exception ex)
            {
                try
                {
                    WriteJsonResponse(ctx.Response, 500, string.Format("{{\"ok\":false,\"error\":\"{0}\"}}", JsonEscape(ex.Message)));
                }
                catch
                {
                }
            }
            finally
            {
                try
                {
                    ctx.Response.OutputStream.Close();
                }
                catch
                {
                }
            }
        }

        private void HandleRequest(HttpListenerContext ctx)
        {
            HttpListenerRequest req = ctx.Request;
            HttpListenerResponse res = ctx.Response;

            AddCorsHeaders(res);

            if (string.Equals(req.HttpMethod, "OPTIONS", StringComparison.OrdinalIgnoreCase))
            {
                res.StatusCode = 204;
                return;
            }

            string path = req.Url.AbsolutePath;
            if (string.IsNullOrEmpty(path))
            {
                path = "/";
            }

            if (string.Equals(path, "/proxy", StringComparison.OrdinalIgnoreCase))
            {
                HandleProxy(req, res);
                return;
            }

            if (string.Equals(path, "/health", StringComparison.OrdinalIgnoreCase))
            {
                string host = ConfigStore.LoadHost();
                string json = string.Format(
                    "{{\"ok\":true,\"app\":\"VoletProfalux-Windows\",\"port\":{0},\"host\":\"{1}\",\"hasDiskAssets\":{2},\"embeddedAssets\":{3}}}",
                    Port,
                    JsonEscape(host),
                    _mobileAppDir != null ? "true" : "false",
                    _embeddedResources.Count);
                WriteJsonResponse(res, 200, json);
                return;
            }

            if (string.Equals(path, "/pc-config", StringComparison.OrdinalIgnoreCase))
            {
                HandlePcConfig(req, res);
                return;
            }

            if (string.Equals(path, "/local-home", StringComparison.OrdinalIgnoreCase))
            {
                HandleLocalHome(req, res);
                return;
            }

            if (path.StartsWith("/velux/", StringComparison.OrdinalIgnoreCase))
            {
                HandleVeluxBridgeProxy(req, res, path);
                return;
            }

            ServeStaticAsset(path, res);
        }

        private void HandleVeluxBridgeProxy(HttpListenerRequest req, HttpListenerResponse res, string path)
        {
            byte[] bodyBytes = null;
            if (req.HasEntityBody)
            {
                using (MemoryStream ms = new MemoryStream())
                {
                    req.InputStream.CopyTo(ms);
                    bodyBytes = ms.ToArray();
                }
            }

            string[] bases = new string[] { "http://127.0.0.1:8765", "http://192.168.1.100:8765" };
            string lastErr = null;

            for (int i = 0; i < bases.Length; i++)
            {
                string targetUrl = bases[i] + path;
                try
                {
                    HttpWebRequest fwd = (HttpWebRequest)WebRequest.Create(targetUrl);
                    fwd.Method = req.HttpMethod;
                    fwd.Timeout = (i == 0) ? 2500 : 15000;
                    if (bodyBytes != null && bodyBytes.Length > 0)
                    {
                        fwd.ContentType = "application/json";
                        fwd.ContentLength = bodyBytes.Length;
                        using (Stream outStream = fwd.GetRequestStream())
                        {
                            outStream.Write(bodyBytes, 0, bodyBytes.Length);
                        }
                    }
                    using (HttpWebResponse resp = (HttpWebResponse)fwd.GetResponse())
                    using (StreamReader sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                    {
                        WriteJsonResponse(res, (int)resp.StatusCode, sr.ReadToEnd());
                        return;
                    }
                }
                catch (WebException wex)
                {
                    if (wex.Response != null)
                    {
                        using (HttpWebResponse errResp = (HttpWebResponse)wex.Response)
                        using (StreamReader sr = new StreamReader(errResp.GetResponseStream(), Encoding.UTF8))
                        {
                            WriteJsonResponse(res, (int)errResp.StatusCode, sr.ReadToEnd());
                            return;
                        }
                    }
                    lastErr = wex.Message;
                }
                catch (Exception ex)
                {
                    lastErr = ex.Message;
                }
            }

            WriteJsonResponse(res, 502, "{\"ok\":false,\"error\":\"Pont VELUX introuvable (ni sur ce PC ni sur 192.168.1.100:8765). Vérifie que le PC principal est allumé avec start-monitor.bat.\"}");
        }

        private string GetPrimaryHomeConfigPath()
        {
            if (!string.IsNullOrEmpty(_mobileAppDir))
            {
                DirectoryInfo parent = Directory.GetParent(_mobileAppDir);
                if (parent != null && parent.Exists)
                {
                    return Path.Combine(parent.FullName, "home-config.json");
                }
            }
            string appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
            string dir = Path.Combine(appData, "VoletProfalux");
            Directory.CreateDirectory(dir);
            return Path.Combine(dir, "home-config.json");
        }

        private string GetAppDataHomeConfigPath()
        {
            string appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
            string dir = Path.Combine(appData, "VoletProfalux");
            Directory.CreateDirectory(dir);
            return Path.Combine(dir, "home-config.json");
        }

        private void HandleLocalHome(HttpListenerRequest req, HttpListenerResponse res)
        {
            string projectFile = GetPrimaryHomeConfigPath();
            string appDataFile = GetAppDataHomeConfigPath();

            if (string.Equals(req.HttpMethod, "POST", StringComparison.OrdinalIgnoreCase))
            {
                string body;
                using (StreamReader reader = new StreamReader(req.InputStream, Encoding.UTF8))
                {
                    body = reader.ReadToEnd();
                }
                if (!string.IsNullOrWhiteSpace(body))
                {
                    try { File.WriteAllText(projectFile, body, Encoding.UTF8); } catch { }
                    if (!string.Equals(projectFile, appDataFile, StringComparison.OrdinalIgnoreCase))
                    {
                        try { File.WriteAllText(appDataFile, body, Encoding.UTF8); } catch { }
                    }
                }
                WriteJsonResponse(res, 200, "{\"ok\":true,\"saved\":true}");
                return;
            }

            string chosen = null;
            if (File.Exists(projectFile) && File.Exists(appDataFile))
            {
                chosen = File.GetLastWriteTimeUtc(projectFile) >= File.GetLastWriteTimeUtc(appDataFile)
                    ? projectFile
                    : appDataFile;
            }
            else if (File.Exists(projectFile)) chosen = projectFile;
            else if (File.Exists(appDataFile)) chosen = appDataFile;

            if (chosen != null)
            {
                WriteJsonResponse(res, 200, File.ReadAllText(chosen, Encoding.UTF8));
            }
            else
            {
                WriteJsonResponse(res, 200, "{\"ok\":true,\"empty\":true,\"devices\":[]}");
            }
        }

        private void HandlePcConfig(HttpListenerRequest req, HttpListenerResponse res)
        {
            if (string.Equals(req.HttpMethod, "POST", StringComparison.OrdinalIgnoreCase))
            {
                string body;
                using (StreamReader reader = new StreamReader(req.InputStream, Encoding.UTF8))
                {
                    body = reader.ReadToEnd();
                }

                string newHost = ExtractJsonStringField(body, "host");
                if (!string.IsNullOrWhiteSpace(newHost))
                {
                    ConfigStore.SaveHost(newHost);
                }
            }

            string currentHost = ConfigStore.LoadHost();
            string json = string.Format(
                "{{\"ok\":true,\"host\":\"{0}\",\"platform\":\"windows\",\"proxy\":true}}",
                JsonEscape(currentHost));
            WriteJsonResponse(res, 200, json);
        }

        private void HandleProxy(HttpListenerRequest req, HttpListenerResponse res)
        {
            string target = GetQueryParameter(req.Url.Query, "target");
            if (string.IsNullOrWhiteSpace(target))
            {
                WriteJsonResponse(res, 400, "{\"ok\":false,\"error\":\"Paramètre 'target' manquant (ex: /proxy?target=http://volet.local/api/status)\"}");
                return;
            }

            Uri targetUri;
            if (!Uri.TryCreate(target, UriKind.Absolute, out targetUri) ||
                (!string.Equals(targetUri.Scheme, "http", StringComparison.OrdinalIgnoreCase) &&
                 !string.Equals(targetUri.Scheme, "https", StringComparison.OrdinalIgnoreCase)))
            {
                WriteJsonResponse(res, 400, "{\"ok\":false,\"error\":\"URL cible invalide : seuls http:// et https:// sont autorisés.\"}");
                return;
            }

            try
            {
                HttpMethod method = new HttpMethod(req.HttpMethod.ToUpperInvariant());
                using (HttpRequestMessage forward = new HttpRequestMessage(method, targetUri))
                {
                    if (req.HasEntityBody &&
                        !string.Equals(req.HttpMethod, "GET", StringComparison.OrdinalIgnoreCase) &&
                        !string.Equals(req.HttpMethod, "HEAD", StringComparison.OrdinalIgnoreCase))
                    {
                        byte[] bodyBytes;
                        using (MemoryStream ms = new MemoryStream())
                        {
                            req.InputStream.CopyTo(ms);
                            bodyBytes = ms.ToArray();
                        }

                        ByteArrayContent content = new ByteArrayContent(bodyBytes);
                        string contentType = string.IsNullOrEmpty(req.ContentType) ? "application/json" : req.ContentType;
                        int semi = contentType.IndexOf(';');
                        string mediaType = semi > 0 ? contentType.Substring(0, semi).Trim() : contentType.Trim();
                        if (!string.IsNullOrEmpty(mediaType))
                        {
                            content.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue(mediaType);
                        }
                        forward.Content = content;
                    }

                    using (HttpResponseMessage upstream = _httpClient.SendAsync(forward).GetAwaiter().GetResult())
                    {
                        byte[] payload = upstream.Content != null
                            ? upstream.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult()
                            : new byte[0];

                        res.StatusCode = (int)upstream.StatusCode;
                        if (upstream.Content != null && upstream.Content.Headers.ContentType != null)
                        {
                            res.ContentType = upstream.Content.Headers.ContentType.ToString();
                        }
                        else
                        {
                            res.ContentType = "application/json; charset=utf-8";
                        }
                        res.Headers["Cache-Control"] = "no-store";
                        res.ContentLength64 = payload.Length;
                        if (payload.Length > 0)
                        {
                            res.OutputStream.Write(payload, 0, payload.Length);
                        }
                    }
                }
            }
            catch (Exception ex)
            {
                string msg = ex.InnerException != null ? ex.InnerException.Message : ex.Message;
                string errJson = string.Format(
                    "{{\"ok\":false,\"error\":\"Impossible de joindre l'ESP32 ({0})\",\"target\":\"{1}\"}}",
                    JsonEscape(msg),
                    JsonEscape(target));
                WriteJsonResponse(res, 502, errJson);
            }
        }

        private void ServeStaticAsset(string urlPath, HttpListenerResponse res)
        {
            string relPath = urlPath.TrimStart('/');
            if (string.IsNullOrEmpty(relPath))
            {
                relPath = "index.html";
            }

            relPath = Uri.UnescapeDataString(relPath).Replace('\\', '/');

            // Protection contre les traversées de répertoires
            if (relPath.Contains(".."))
            {
                WriteTextResponse(res, 403, "Accès refusé", "text/plain; charset=utf-8");
                return;
            }

            // 1. Priorité au dossier ../../mobile-app sur disque
            if (_mobileAppDir != null)
            {
                string fullDiskPath = Path.GetFullPath(Path.Combine(_mobileAppDir, relPath.Replace('/', Path.DirectorySeparatorChar)));
                if (fullDiskPath.StartsWith(_mobileAppDir, StringComparison.OrdinalIgnoreCase) && File.Exists(fullDiskPath))
                {
                    byte[] bytes = File.ReadAllBytes(fullDiskPath);
                    WriteAssetBytes(res, bytes, GetMimeType(relPath));
                    return;
                }
            }

            // 2. Secours : ressources embarquées .NET (si VoletProfalux.exe est exécuté seul sur le Bureau)
            string resourceName;
            if (_embeddedResources.TryGetValue(relPath, out resourceName))
            {
                using (Stream stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(resourceName))
                {
                    if (stream != null)
                    {
                        using (MemoryStream ms = new MemoryStream())
                        {
                            stream.CopyTo(ms);
                            WriteAssetBytes(res, ms.ToArray(), GetMimeType(relPath));
                            return;
                        }
                    }
                }
            }

            // 3. Page de secours autonome si aucun asset mobile-app n'est présent
            if (string.Equals(relPath, "index.html", StringComparison.OrdinalIgnoreCase))
            {
                WriteTextResponse(res, 200, BuildFallbackHtml(), "text/html; charset=utf-8");
                return;
            }

            WriteTextResponse(res, 404, "Fichier introuvable : " + relPath, "text/plain; charset=utf-8");
        }

        private static void WriteAssetBytes(HttpListenerResponse res, byte[] bytes, string mimeType)
        {
            res.StatusCode = 200;
            res.ContentType = mimeType;
            res.Headers["Cache-Control"] = "no-cache";
            res.ContentLength64 = bytes.Length;
            res.OutputStream.Write(bytes, 0, bytes.Length);
        }

        private static void WriteJsonResponse(HttpListenerResponse res, int statusCode, string json)
        {
            WriteTextResponse(res, statusCode, json, "application/json; charset=utf-8");
        }

        private static void WriteTextResponse(HttpListenerResponse res, int statusCode, string text, string contentType)
        {
            byte[] data = Encoding.UTF8.GetBytes(text);
            res.StatusCode = statusCode;
            res.ContentType = contentType;
            res.Headers["Cache-Control"] = "no-store";
            res.ContentLength64 = data.Length;
            res.OutputStream.Write(data, 0, data.Length);
        }

        private static void AddCorsHeaders(HttpListenerResponse res)
        {
            res.Headers["Access-Control-Allow-Origin"] = "*";
            res.Headers["Access-Control-Allow-Methods"] = "GET, POST, PUT, DELETE, OPTIONS";
            res.Headers["Access-Control-Allow-Headers"] = "Content-Type";
        }

        private static string GetMimeType(string path)
        {
            string ext = Path.GetExtension(path).ToLowerInvariant();
            if (ext == ".html" || ext == ".htm") return "text/html; charset=utf-8";
            if (ext == ".css") return "text/css; charset=utf-8";
            if (ext == ".js" || ext == ".mjs") return "application/javascript; charset=utf-8";
            if (ext == ".json") return "application/json; charset=utf-8";
            if (ext == ".webmanifest") return "application/manifest+json; charset=utf-8";
            if (ext == ".svg") return "image/svg+xml";
            if (ext == ".png") return "image/png";
            if (ext == ".jpg" || ext == ".jpeg") return "image/jpeg";
            if (ext == ".ico") return "image/x-icon";
            if (ext == ".woff2") return "font/woff2";
            if (ext == ".woff") return "font/woff";
            if (ext == ".txt") return "text/plain; charset=utf-8";
            return "application/octet-stream";
        }

        private static string GetQueryParameter(string query, string key)
        {
            if (string.IsNullOrEmpty(query)) return null;
            string q = query.StartsWith("?") ? query.Substring(1) : query;
            string[] parts = q.Split('&');
            for (int i = 0; i < parts.Length; i++)
            {
                int eq = parts[i].IndexOf('=');
                if (eq > 0)
                {
                    string k = Uri.UnescapeDataString(parts[i].Substring(0, eq).Replace('+', ' '));
                    if (string.Equals(k, key, StringComparison.OrdinalIgnoreCase))
                    {
                        string v = parts[i].Substring(eq + 1).Replace('+', ' ');
                        return Uri.UnescapeDataString(v);
                    }
                }
            }
            return null;
        }

        private static string ExtractJsonStringField(string json, string fieldName)
        {
            if (string.IsNullOrEmpty(json)) return null;
            string marker = "\"" + fieldName + "\"";
            int idx = json.IndexOf(marker, StringComparison.OrdinalIgnoreCase);
            if (idx < 0) return null;
            int colon = json.IndexOf(':', idx + marker.Length);
            if (colon < 0) return null;
            int firstQuote = json.IndexOf('"', colon + 1);
            if (firstQuote < 0) return null;
            StringBuilder sb = new StringBuilder();
            for (int i = firstQuote + 1; i < json.Length; i++)
            {
                char c = json[i];
                if (c == '\\' && i + 1 < json.Length)
                {
                    i++;
                    sb.Append(json[i]);
                }
                else if (c == '"')
                {
                    break;
                }
                else
                {
                    sb.Append(c);
                }
            }
            return sb.ToString();
        }

        private static string JsonEscape(string s)
        {
            if (string.IsNullOrEmpty(s)) return string.Empty;
            return s.Replace("\\", "\\\\")
                    .Replace("\"", "\\\"")
                    .Replace("\r", "\\r")
                    .Replace("\n", "\\n");
        }

        private string BuildFallbackHtml()
        {
            string host = ConfigStore.LoadHost();
            return "<!DOCTYPE html><html lang=\"fr\"><head><meta charset=\"utf-8\">"
                + "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
                + "<title>Volet Profalux — Mode secours PC</title>"
                + "<style>body{font-family:'Segoe UI',sans-serif;background:#0f172a;color:#f8fafc;margin:0;padding:32px;display:flex;justify-content:center;}"
                + ".card{max-width:520px;width:100%;background:#1e293b;border:1px solid #334155;border-radius:16px;padding:28px;box-shadow:0 20px 40px rgba(0,0,0,.35);}"
                + "h1{margin-top:0;font-size:1.5rem;}p{color:#cbd5e1;line-height:1.5;}"
                + ".row{display:flex;gap:12px;margin:18px 0;}button{flex:1;padding:14px;border:none;border-radius:10px;font-size:1rem;font-weight:600;cursor:pointer;color:#fff;background:#2563eb;}"
                + "button.stop{background:#dc2626;}button:hover{filter:brightness(1.1);}"
                + "input{width:100%;box-sizing:border-box;padding:10px 12px;border-radius:8px;border:1px solid #475569;background:#0f172a;color:#f8fafc;font-size:1rem;}"
                + "#msg{margin-top:14px;min-height:22px;color:#38bdf8;font-size:.95rem;}</style></head><body>"
                + "<div class=\"card\"><h1>Volet Profalux — Application PC</h1>"
                + "<p>Le serveur local Windows est actif, mais les fichiers de l'interface <code>mobile-app</code> n'ont pas encore été compilés dans cet exécutable. Vous pouvez tout de même piloter votre volet directement ci-dessous :</p>"
                + "<label>Adresse ESP32-C6</label><input id=\"host\" value=\"" + host + "\">"
                + "<div class=\"row\"><button onclick=\"cmd('open')\">▲ Monter</button><button class=\"stop\" onclick=\"cmd('stop')\">■ Stop</button><button onclick=\"cmd('close')\">▼ Descendre</button></div>"
                + "<div id=\"msg\">Prêt.</div></div>"
                + "<script>async function cmd(a){const h=document.getElementById('host').value.replace(/\\/+$/,'');"
                + "const m=document.getElementById('msg');m.textContent='Envoi de '+a+'...';"
                + "try{const r=await fetch('/proxy?target='+encodeURIComponent(h+'/api/control'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:a})});"
                + "const t=await r.text();m.textContent=r.ok?'Commande envoyée ('+t+')':'Erreur HTTP '+r.status+': '+t;}"
                + "catch(e){m.textContent='Erreur réseau : '+e.message;}}</script></body></html>";
        }

        public void Dispose()
        {
            _running = false;
            try
            {
                if (_listener.IsListening)
                {
                    _listener.Stop();
                }
                _listener.Close();
            }
            catch
            {
            }

            try
            {
                _httpClient.Dispose();
            }
            catch
            {
            }
        }
    }

    internal sealed class HostConfigDialog : Form
    {
        private readonly TextBox _hostTextBox;
        private readonly Label _statusLabel;
        private readonly Button _testButton;
        private readonly Button _saveButton;
        private readonly Button _cancelButton;

        public string SelectedHost { get { return ConfigStore.NormalizeHost(_hostTextBox.Text); } }

        public HostConfigDialog(string currentHost)
        {
            Text = "Configurer l'adresse ESP32 — Volet Profalux";
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            MinimizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(440, 210);
            Font = new Font("Segoe UI", 9.5f);
            BackColor = Color.FromArgb(248, 250, 252);

            Label titleLabel = new Label();
            titleLabel.Text = "Adresse réseau du boîtier ESP32-C6 :";
            titleLabel.Location = new Point(18, 18);
            titleLabel.AutoSize = true;
            titleLabel.Font = new Font("Segoe UI", 10f, FontStyle.Bold);
            Controls.Add(titleLabel);

            Label hintLabel = new Label();
            hintLabel.Text = "Exemple : http://volet.local ou http://192.168.1.42";
            hintLabel.Location = new Point(18, 42);
            hintLabel.AutoSize = true;
            hintLabel.ForeColor = Color.FromArgb(100, 116, 139);
            Controls.Add(hintLabel);

            _hostTextBox = new TextBox();
            _hostTextBox.Text = currentHost;
            _hostTextBox.Location = new Point(18, 68);
            _hostTextBox.Size = new Size(404, 28);
            Controls.Add(_hostTextBox);

            _statusLabel = new Label();
            _statusLabel.Text = "Sauvegardé dans %APPDATA%\\VoletProfalux\\host.txt";
            _statusLabel.Location = new Point(18, 106);
            _statusLabel.Size = new Size(404, 36);
            _statusLabel.ForeColor = Color.FromArgb(71, 85, 105);
            Controls.Add(_statusLabel);

            _testButton = new Button();
            _testButton.Text = "Tester la connexion";
            _testButton.Location = new Point(18, 158);
            _testButton.Size = new Size(148, 32);
            _testButton.Click += OnTestClick;
            Controls.Add(_testButton);

            _saveButton = new Button();
            _saveButton.Text = "Enregistrer";
            _saveButton.Location = new Point(232, 158);
            _saveButton.Size = new Size(92, 32);
            _saveButton.DialogResult = DialogResult.OK;
            Controls.Add(_saveButton);

            _cancelButton = new Button();
            _cancelButton.Text = "Annuler";
            _cancelButton.Location = new Point(330, 158);
            _cancelButton.Size = new Size(92, 32);
            _cancelButton.DialogResult = DialogResult.Cancel;
            Controls.Add(_cancelButton);

            AcceptButton = _saveButton;
            CancelButton = _cancelButton;
        }

        private void OnTestClick(object sender, EventArgs e)
        {
            string host = ConfigStore.NormalizeHost(_hostTextBox.Text);
            _hostTextBox.Text = host;
            _testButton.Enabled = false;
            _statusLabel.ForeColor = Color.FromArgb(37, 99, 235);
            _statusLabel.Text = "Connexion à " + host + "/api/status...";

            ThreadPool.QueueUserWorkItem(delegate
            {
                string resultMessage;
                Color resultColor;
                try
                {
                    using (HttpClient client = new HttpClient())
                    {
                        client.Timeout = TimeSpan.FromSeconds(4);
                        HttpResponseMessage resp = client.GetAsync(host + "/api/status").GetAwaiter().GetResult();
                        if (resp.IsSuccessStatusCode)
                        {
                            resultMessage = "Connexion réussie ! L'ESP32-C6 a répondu (HTTP 200).";
                            resultColor = Color.FromArgb(22, 163, 74);
                        }
                        else
                        {
                            resultMessage = string.Format("L'ESP32 a répondu avec le code HTTP {0}.", (int)resp.StatusCode);
                            resultColor = Color.FromArgb(217, 119, 6);
                        }
                    }
                }
                catch (Exception ex)
                {
                    string err = ex.InnerException != null ? ex.InnerException.Message : ex.Message;
                    resultMessage = "Échec de connexion : " + err;
                    resultColor = Color.FromArgb(220, 38, 38);
                }

                if (!IsDisposed && IsHandleCreated)
                {
                    BeginInvoke((MethodInvoker)delegate
                    {
                        _statusLabel.ForeColor = resultColor;
                        _statusLabel.Text = resultMessage;
                        _testButton.Enabled = true;
                    });
                }
            });
        }
    }

    internal sealed class VoletTrayApplicationContext : ApplicationContext
    {
        private readonly LocalWebServer _server;
        private readonly NotifyIcon _notifyIcon;
        private readonly Icon _appIcon;
        private readonly HttpClient _controlClient;

        public VoletTrayApplicationContext()
        {
            _server = new LocalWebServer();
            ConfigStore.SaveActivePort(_server.Port);

            _controlClient = new HttpClient();
            _controlClient.Timeout = TimeSpan.FromSeconds(5);

            _appIcon = TrayIconFactory.CreateVoletIcon();

            ContextMenuStrip menu = new ContextMenuStrip();

            ToolStripMenuItem openItem = new ToolStripMenuItem("Ouvrir Volet Profalux");
            openItem.Font = new Font(menu.Font, FontStyle.Bold);
            openItem.Click += delegate { BrowserLauncher.OpenAppWindow(_server.BaseUrl); };
            menu.Items.Add(openItem);

            menu.Items.Add(new ToolStripSeparator());

            ToolStripMenuItem upItem = new ToolStripMenuItem("▲ Monter le volet");
            upItem.Click += delegate { SendShutterCommand("open", "Montée du volet envoyée."); };
            menu.Items.Add(upItem);

            ToolStripMenuItem stopItem = new ToolStripMenuItem("■ Stop");
            stopItem.Click += delegate { SendShutterCommand("stop", "Arrêt du volet envoyé."); };
            menu.Items.Add(stopItem);

            ToolStripMenuItem downItem = new ToolStripMenuItem("▼ Descendre le volet");
            downItem.Click += delegate { SendShutterCommand("close", "Descente du volet envoyée."); };
            menu.Items.Add(downItem);

            menu.Items.Add(new ToolStripSeparator());

            ToolStripMenuItem configItem = new ToolStripMenuItem("Configurer l'adresse ESP32...");
            configItem.Click += OnConfigureHost;
            menu.Items.Add(configItem);

            ToolStripMenuItem quitItem = new ToolStripMenuItem("Quitter");
            quitItem.Click += OnExitClick;
            menu.Items.Add(quitItem);

            _notifyIcon = new NotifyIcon();
            _notifyIcon.Icon = _appIcon;
            _notifyIcon.Text = "Volet Profalux — Contrôle ESP32-C6";
            _notifyIcon.ContextMenuStrip = menu;
            _notifyIcon.Visible = true;
            _notifyIcon.DoubleClick += delegate { BrowserLauncher.OpenAppWindow(_server.BaseUrl); };

            // Ouverture automatique de la fenêtre applicative dédiée
            BrowserLauncher.OpenAppWindow(_server.BaseUrl);

            _notifyIcon.ShowBalloonTip(
                3500,
                "Volet Profalux",
                "Application prête. Clic droit sur cette icône pour monter, arrêter ou descendre le volet rapidement.",
                ToolTipIcon.Info);
        }

        private void SendShutterCommand(string action, string successMessage)
        {
            string host = ConfigStore.LoadHost();
            string url = host + "/api/control";
            string payload = string.Format("{{\"action\":\"{0}\"}}", action);

            ThreadPool.QueueUserWorkItem(delegate
            {
                try
                {
                    using (StringContent content = new StringContent(payload, Encoding.UTF8, "application/json"))
                    using (HttpResponseMessage resp = _controlClient.PostAsync(url, content).GetAwaiter().GetResult())
                    {
                        if (resp.IsSuccessStatusCode)
                        {
                            ShowBalloon("Volet Profalux", successMessage, ToolTipIcon.Info);
                        }
                        else
                        {
                            ShowBalloon(
                                "Volet Profalux — Erreur",
                                string.Format("L'ESP32 ({0}) a répondu HTTP {1}.", host, (int)resp.StatusCode),
                                ToolTipIcon.Warning);
                        }
                    }
                }
                catch (Exception ex)
                {
                    string err = ex.InnerException != null ? ex.InnerException.Message : ex.Message;
                    ShowBalloon(
                        "Volet Profalux — Hors ligne",
                        string.Format("Impossible de joindre {0} : {1}", host, err),
                        ToolTipIcon.Error);
                }
            });
        }

        private void ShowBalloon(string title, string message, ToolTipIcon icon)
        {
            try
            {
                _notifyIcon.ShowBalloonTip(3000, title, message, icon);
            }
            catch
            {
            }
        }

        private void OnConfigureHost(object sender, EventArgs e)
        {
            string current = ConfigStore.LoadHost();
            using (HostConfigDialog dlg = new HostConfigDialog(current))
            {
                if (dlg.ShowDialog() == DialogResult.OK)
                {
                    ConfigStore.SaveHost(dlg.SelectedHost);
                    ShowBalloon(
                        "Volet Profalux",
                        string.Format("Adresse ESP32 enregistrée : {0}", dlg.SelectedHost),
                        ToolTipIcon.Info);
                }
            }
        }

        private void OnExitClick(object sender, EventArgs e)
        {
            ExitThread();
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                ConfigStore.ClearActivePort();

                if (_notifyIcon != null)
                {
                    _notifyIcon.Visible = false;
                    _notifyIcon.Dispose();
                }

                if (_appIcon != null)
                {
                    _appIcon.Dispose();
                }

                if (_server != null)
                {
                    _server.Dispose();
                }

                if (_controlClient != null)
                {
                    _controlClient.Dispose();
                }
            }
            base.Dispose(disposing);
        }
    }
}
