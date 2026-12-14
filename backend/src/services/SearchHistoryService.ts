import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

interface SearchHistoryFile {
  items: string[];
}

const INITIAL_HISTORY_ITEMS = [
  "Tester",
  "AI",
  "Systémový analytik",
  "Umělá inteligence",
  "IS/IT: Vývoj aplikací a systémů",
];

export class SearchHistoryService {
  private readonly filePath = this.resolveHistoryFilePath();

  public async initialize(): Promise<void> {
    await this.readHistoryFile();
  }

  public async getItems(): Promise<string[]> {
    const history = await this.readHistoryFile();

    return history.items;
  }

  public async saveKeyword(keyword: string): Promise<string[]> {
    const normalizedKeyword = keyword.trim();

    if (normalizedKeyword === "") {
      return this.getItems();
    }

    const history = await this.readHistoryFile();
    const remainingItems = history.items.filter((item) => {
      return item.toLowerCase() !== normalizedKeyword.toLowerCase();
    });
    const updatedItems = [normalizedKeyword, ...remainingItems].slice(0, 10);

    await this.writeHistoryFile({
      items: updatedItems,
    });

    return updatedItems;
  }

  private async readHistoryFile(): Promise<SearchHistoryFile> {
    await this.ensureHistoryFile();

    try {
      const rawContent = await readFile(this.filePath, "utf8");
      const parsedContent = JSON.parse(rawContent) as SearchHistoryFile;

      if (!Array.isArray(parsedContent.items)) {
        const seededHistory = this.createSeedHistory();
        await this.writeHistoryFile(seededHistory);
        return seededHistory;
      }

      const normalizedItems = parsedContent.items
        .filter((item): item is string => {
          return typeof item === "string";
        })
        .map((item) => item.trim())
        .filter((item) => item !== "");

      if (normalizedItems.length === 0) {
        const seededHistory = this.createSeedHistory();
        await this.writeHistoryFile(seededHistory);
        return seededHistory;
      }

      return {
        items: normalizedItems,
      };
    } catch {
      const seededHistory = this.createSeedHistory();
      await this.writeHistoryFile(seededHistory);
      return seededHistory;
    }
  }

  private async ensureHistoryFile(): Promise<void> {
    const directoryPath = path.dirname(this.filePath);

    await mkdir(directoryPath, {
      recursive: true,
    });

    try {
      await readFile(this.filePath, "utf8");
    } catch {
      await this.writeHistoryFile(this.createSeedHistory());
    }
  }

  private async writeHistoryFile(history: SearchHistoryFile): Promise<void> {
    await writeFile(this.filePath, JSON.stringify(history, null, 2), "utf8");
  }

  private createSeedHistory(): SearchHistoryFile {
    return {
      items: [...INITIAL_HISTORY_ITEMS],
    };
  }

  private resolveHistoryFilePath(): string {
    const dataDirEnv = process.env.DATA_DIR?.trim();
    if (dataDirEnv) {
      return path.join(path.resolve(dataDirEnv), "search-history.json");
    }

    const candidatePaths = [
      path.resolve(__dirname, "../../../data/search-history.json"),
      path.resolve(__dirname, "../../../../data/search-history.json"),
      path.resolve(process.cwd(), "data/search-history.json"),
      path.resolve(process.cwd(), "../data/search-history.json"),
    ];

    for (const candidatePath of candidatePaths) {
      const dataDirectoryPath = path.dirname(candidatePath);
      const projectRootPath = path.dirname(dataDirectoryPath);

      if (
        existsSync(dataDirectoryPath) &&
        existsSync(path.join(projectRootPath, "package.json"))
      ) {
        return candidatePath;
      }
    }

    return candidatePaths[0];
  }
}
