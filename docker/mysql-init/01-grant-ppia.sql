-- Local development only. `prisma migrate dev` creates a temporary "shadow"
-- database to check migrations, so the app user needs rights beyond the `ppia`
-- database the image grants by default.
GRANT ALL PRIVILEGES ON *.* TO 'ppia'@'%';
FLUSH PRIVILEGES;
