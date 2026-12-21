@echo off
title Autoriser le telephone (Port 8765) - Volet Profalux
echo Ouverture du port 8765 dans le Pare-feu Windows (clique sur Oui)...
powershell -NoProfile -Command "Start-Process netsh -Verb RunAs -Wait -ArgumentList 'advfirewall firewall add rule name=VoletProfalux8765 dir=in action=allow protocol=TCP localport=8765'"
echo.
echo Termine ! Verification de la regle :
netsh advfirewall firewall show rule name=VoletProfalux8765
echo.
pause
