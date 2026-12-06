CREATE VIRTUAL TABLE `lit_passages_fts` USING fts5(
  text,
  passage_id UNINDEXED,
  paper_id UNINDEXED
);
--> statement-breakpoint
CREATE VIRTUAL TABLE `lit_passage_vec` USING vec0(
  embedding float[384]
);
--> statement-breakpoint
CREATE TRIGGER `lit_passages_fts_ai` AFTER INSERT ON `lit_passages` BEGIN
  INSERT INTO `lit_passages_fts`(rowid, text, passage_id, paper_id)
  VALUES (new.rowid, new.text, new.id, new.paper_id);
END;
--> statement-breakpoint
CREATE TRIGGER `lit_passages_fts_ad` AFTER DELETE ON `lit_passages` BEGIN
  DELETE FROM `lit_passages_fts` WHERE rowid = old.rowid;
END;
--> statement-breakpoint
CREATE TRIGGER `lit_passages_fts_au` AFTER UPDATE OF text ON `lit_passages` BEGIN
  UPDATE `lit_passages_fts` SET text = new.text WHERE rowid = old.rowid;
END;
--> statement-breakpoint
CREATE TRIGGER `lit_passages_vec_ad` AFTER DELETE ON `lit_passages` BEGIN
  DELETE FROM `lit_passage_vec` WHERE rowid = old.vec_rowid;
END;
