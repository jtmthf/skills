#!/usr/bin/env node
import { Command } from "commander";
import { addEntry } from "./commands/add.js";
import { report } from "./commands/report.js";

const program = new Command();
program.name("ledger").description("Personal expense tracker");

program
  .command("add <description> <amount>")
  .option("--category <name>", "expense category")
  .action(addEntry);

program
  .command("report")
  .option("--month <yyyy-mm>", "month to report on")
  .action(report);

program.parse();
