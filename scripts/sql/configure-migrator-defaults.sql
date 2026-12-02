-- =============================================================================
-- VIT Carpool: Configure Migrator Default Privileges (Run as carpool_migrator)
-- Direct self-owned default privilege configuration
-- =============================================================================

ALTER DEFAULT PRIVILEGES IN SCHEMA public 
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO carpool_app;

ALTER DEFAULT PRIVILEGES IN SCHEMA public 
    GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO carpool_app;

