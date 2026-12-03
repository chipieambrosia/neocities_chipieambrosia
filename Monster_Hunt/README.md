# Monster Hunt dolgozatfelület

Különálló, statikus felület a Caerusia alkalmazástól. A HTML a Neocities tárhelyre kerül, az eredmények és a tesztek a meglévő Supabase-projektben tárolódnak.

## Tanári hozzáférés

A tanári felülethez nem kell Google- vagy Supabase-belépés. A tulajdonos személyes tanári könyvjelzője egy titkos hozzáférési kulcsot tartalmaz; az oldal első megnyitásakor az eszköz helyi tárhelyére menti, majd eltávolítja a címsorból. A tanári könyvjelzőt nem szabad diákokkal megosztani.

## Használat

1. Nyisd meg a személyes tanári könyvjelződet.
2. Illeszd be a Duel List táblázat linkjét, kattints a lista betöltésére, válaszd ki a lapfület és a szavakat.
3. Add meg a dolgozat nevét és a csoportot; szükség esetén tölts fel GIF-et, majd hozd létre a dolgozatot.
4. Az Archívumban másold ki a diáklinket, a javítási/eredménylistát vagy a Monster Hunt kivetítő linkjét. A kivetítő új ablakban nyitható meg.

A kivetítő három másodpercenként frissül. A beküldött tanulók nevét, pontszámát, összesített sebzését és a szörny HP-ját mutatja; válaszokat és megoldásokat nem. A HP logikája megegyezik a korábbi Monster Hunt lappal: induló HP = 5 + 13 × beküldő vadászok száma; a beküldött pontok sebzésként levonódnak.

A forrás Google Sheetet állítsd „Bárki a link birtokában — Megtekintő” hozzáférésre, hogy a weboldal engedélyezés és Google-belépés nélkül be tudja olvasni a lapfüleket és a CSV-adatokat. A teszt a létrehozáskor pillanatképet ment a szólistáról, így a későbbi módosítások nem írják át.

Az automatikus javítás kis- és nagybetűtől független; a BLOCK mezőben perjellel elválasztott változatokat elfogadja. A diák csak az összpontot látja. A szerkesztési link privát tokennel védi a beküldést.

## Adatvédelem és backend

Az adatbázis mh_* táblákat használ, RLS engedélyezve van, a táblákhoz az anon és authenticated szerepkörök közvetlen hozzáférése vissza van vonva. A böngésző csak a publishable kulcsot és a tanári hozzáférési kulcsot küldi; a service-role kulcs kizárólag az Edge Function szerveroldali környezetében marad. A közös kivetítő kifejezetten nyilvános név/pont/HP összesítést ad.

- Migrációk: supabase/migrations/
- Dolgozat API: supabase/functions/monster-hunt-api/index.ts
- Duel List beolvasás: supabase/functions/duel-sheets/index.ts

A Neocitiesre feltöltést a repository GitHub Actions munkafolyamata végzi. A meglévő Project 4 oldal feltöltése változatlanul megmaradt.