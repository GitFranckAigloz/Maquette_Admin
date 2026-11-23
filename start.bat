@echo off
echo.
echo  Maquette Admin - LumivaPDF
echo  ===========================
echo.

:: Verifier que node est disponible
where node >nul 2>nul
if errorlevel 1 (
    echo  [ERREUR] Node.js n'est pas installe ou pas dans le PATH.
    echo  Installer : winget install -e --id OpenJS.NodeJS.LTS
    echo.
    pause
    exit /b 1
)

echo  Demarrage du serveur sur http://127.0.0.1:5050 ...
echo  Ouvrir l'URL ci-dessus dans le navigateur.
echo  Fermer cette fenetre pour arreter le serveur.
echo.

:: Ouvrir le navigateur apres 1,5 s
start "" cmd /c "timeout /t 2 >nul && start http://127.0.0.1:5050"

:: --watch : le serveur redemarre tout seul quand server.js ou ses modules changent
:: (Node 20 ou plus ; sinon, lancement classique)
node -e "process.exit(+process.versions.node.split('.')[0] >= 20 ? 0 : 1)"
if errorlevel 1 (
    node "%~dp0server.js"
) else (
    node --watch "%~dp0server.js"
)
pause
