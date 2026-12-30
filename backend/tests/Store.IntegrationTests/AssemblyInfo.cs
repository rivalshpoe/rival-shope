// Program.cs uses the static Serilog bootstrap logger, so two test hosts cannot start at the same time.
[assembly: CollectionBehavior(DisableTestParallelization = true)]
