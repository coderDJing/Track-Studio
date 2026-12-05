using System;
using System.IO;

namespace TrackStudioInstallerUi
{
  internal sealed class InstallerUpdateRollback
  {
    private readonly string installLocation;
    private readonly string stagingLocation;
    private readonly string backupLocation;
    private readonly string executableName;

    internal InstallerUpdateRollback(string sessionFile)
    {
      installLocation = InstallerSession.Read(sessionFile, "rollback", "installLocation");
      stagingLocation = InstallerSession.Read(sessionFile, "rollback", "stagingLocation");
      backupLocation = InstallerSession.Read(sessionFile, "rollback", "backupLocation");
      executableName = InstallerSession.Read(sessionFile, "rollback", "executableName");
    }

    internal bool RestoreFiles()
    {
      if (string.IsNullOrWhiteSpace(installLocation) || string.IsNullOrWhiteSpace(executableName))
        return false;
      try
      {
        bool hasBackup = !string.IsNullOrWhiteSpace(backupLocation) && Directory.Exists(backupLocation);
        if (hasBackup && !Directory.Exists(installLocation))
        {
          Directory.Move(backupLocation, installLocation);
        }
        if (!string.IsNullOrWhiteSpace(stagingLocation) && Directory.Exists(stagingLocation))
        {
          Directory.Delete(stagingLocation, true);
        }
        return File.Exists(Path.Combine(installLocation, executableName));
      }
      catch (Exception exception)
      {
        InstallerDiagnosticLog.Write("rollback files failed " + exception);
        return false;
      }
    }
  }
}
